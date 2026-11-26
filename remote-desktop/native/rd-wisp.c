// Native WebTransport bridge for Abstract Remote. Uses holyWisp's client;
// stdin/stdout carry [u32 BE length][one datagram/input event].
#include "holywisp/client.h"
#include "holywisp/hw.h"
#include "holywisp/sys.h"
#include "holywisp/wisp.h"

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int write_full(int fd, const uint8_t *p, size_t n) {
	while (n) {
		ssize_t r = write(fd, p, n);
		if (r < 0 && errno == EINTR) continue;
		if (r <= 0) return -1;
		p += r;
		n -= (size_t)r;
	}
	return 0;
}

static int decode_pin(const char *s, uint8_t out[32]) {
	static const char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	uint32_t acc = 0;
	int bits = 0;
	size_t n = 0;
	if (!s || !*s) return -1;
	for (; *s && *s != '='; s++) {
		const char *p = strchr(alphabet, *s);
		if (!p) return -1;
		acc = (acc << 6) | (uint32_t)(p - alphabet);
		bits += 6;
		if (bits >= 8) {
			if (n == 32) return -1;
			bits -= 8;
			out[n++] = (uint8_t)(acc >> bits);
		}
	}
	if (n != 32 || bits != 2 || (acc & 3)) return -1;
	if (*s == '=') s++;
	return !*s ? 0 : -1;
}

static int drain(hw_client *client, uint32_t id, int udp) {
	hw_client_event event;
	int result;
	while ((result = hw_client_poll(client, 0, &event)) > 0) {
		if (event.type == HW_CEV_DATA && event.stream_id == id) {
			if (event.len > 65536) return -1;
			if (udp) {
				uint8_t header[4] = {(uint8_t)(event.len >> 24), (uint8_t)(event.len >> 16),
				                     (uint8_t)(event.len >> 8), (uint8_t)event.len};
				if (write_full(STDOUT_FILENO, header, 4)) return -1;
			}
			// TCP already contains application length prefixes; Wisp DATA boundaries
			// can split or combine them. Do not add another layer of framing.
			if (write_full(STDOUT_FILENO, event.data, event.len)) return -1;
		} else if (event.type == HW_CEV_CLOSE && (event.stream_id == id || event.stream_id == 0)) {
			fprintf(stderr, "relay stream closed (reason 0x%02x)\n", event.reason);
			return -1;
		}
	}
	return result < 0 ? -1 : 0;
}

int main(int argc, char **argv) {
	if (argc != 5 || (strcmp(argv[4], "udp") && strcmp(argv[4], "tcp"))) {
		fprintf(stderr, "usage: rd-wisp HOST PORT TARGET_PORT MODE\nRD_WISP_PASSWORD, RD_WISP_PIN and RD_WISP_ORIGIN come from the environment.\n");
		return 2;
	}
	signal(SIGPIPE, SIG_IGN);
	char *end;
	long port = strtol(argv[2], &end, 10);
	if (!*argv[2] || *end || port < 1 || port > 65535) { fprintf(stderr, "invalid relay port\n"); return 2; }
	long target = strtol(argv[3], &end, 10);
	if (!*argv[3] || *end || target < 1 || target > 65535) { fprintf(stderr, "invalid target port\n"); return 2; }
	int udp = !strcmp(argv[4], "udp");
	uint8_t pin[32];
	int has_pin = decode_pin(getenv("RD_WISP_PIN"), pin) == 0;
	if (!has_pin) {
		fprintf(stderr, "invalid or missing relay certificate pin\n");
		return 2;
	}
	hw_client_opts opts;
	hw_client_opts_defaults(&opts);
	opts.host = argv[1];
	opts.port = (uint16_t)port;
	opts.v2 = 1;
	opts.webtransport = 1;
	opts.path = "/";
	opts.user = "rd";
	opts.pass = getenv("RD_WISP_PASSWORD");
	opts.origin = getenv("RD_WISP_ORIGIN");
	opts.pin_sha256 = has_pin ? pin : NULL;
	opts.timeout_ms = 10000;
	opts.max_queue_bytes = 2 * 1024 * 1024;
	char error[256];
	hw_client *client = hw_client_connect(&opts, error, sizeof(error));
	if (!client) {
		fprintf(stderr, "relay connection failed: %s\n", error);
		return 1;
	}
	if (!hw_client_authenticated(client)) {
		fprintf(stderr, "relay did not authenticate the connection\n");
		hw_client_free(client);
		return 1;
	}
	uint32_t stream;
	if (hw_client_open(client, udp ? HW_STREAM_UDP : HW_STREAM_TCP,
	                   "127.0.0.1", (uint16_t)target, &stream) != 0) {
		fprintf(stderr, "cannot open VPS pairing stream\n");
		hw_client_free(client);
		return 1;
	}
	uint8_t buffer[65540];
	size_t used = 0;
	int status = 1;
	int flags = fcntl(STDIN_FILENO, F_GETFL);
	if (flags < 0 || fcntl(STDIN_FILENO, F_SETFL, flags | O_NONBLOCK) < 0) {
		perror("relay stdin");
		hw_client_free(client);
		return 1;
	}
	for (;;) {
		if (drain(client, stream, udp)) break;
		struct pollfd fds[2] = {{hw_client_fd(client), POLLIN, 0}, {STDIN_FILENO, POLLIN, 0}};
		int64_t wait = hw_client_wait_us(client);
		int ready = hw_sys_poll_us(fds, 2, wait);
		if (ready < 0) {
			if (errno == EINTR) continue;
			break;
		}
		if (ready == 0) continue; // The next drain services the QUIC timer, even without socket traffic.
		if (fds[1].revents & (POLLIN | POLLHUP)) {
			ssize_t n = read(STDIN_FILENO, buffer + used, sizeof(buffer) - used);
			if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
			if (n <= 0) { if (n == 0 && used == 0) status = 0; break; }
			used += (size_t)n;
			size_t offset = 0;
			while (used - offset >= 4) {
				const uint8_t *p = buffer + offset;
				size_t size = (size_t)p[0] << 24 | (size_t)p[1] << 16 | (size_t)p[2] << 8 | p[3];
				if (!size || size > 65536) { fprintf(stderr,"invalid helper record length\n"); goto done; }
				if (used - offset < size + 4) break;
				int result = hw_client_send(client, stream, p + (udp ? 4 : 0), size + (udp ? 0 : 4));
				if (result != 0) { fprintf(stderr,"relay send failed (%d)\n",result); goto done; }
				offset += size + 4;
			}
			used -= offset;
			if (used) memmove(buffer, buffer + offset, used);
		}
	}
done:
	if (status != 0) fprintf(stderr, "relay transport ended before clean shutdown\n");
	hw_client_free(client);
	return status;
}
