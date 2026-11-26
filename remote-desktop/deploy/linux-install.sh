#!/bin/sh
set -eu
cd -- "$(dirname -- "$0")"
sudo install -m0755 rd-linux rd-wisp /usr/local/bin/
sudo install -Dm0644 holyWisp-LICENSE /usr/share/licenses/abstract-remote/holyWisp-LICENSE
echo 'KERNEL=="uinput", MODE="0660", GROUP="input", OPTIONS+="static_node=uinput"' | sudo tee /etc/udev/rules.d/99-uinput.rules >/dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger
sudo usermod -aG input "$(id -un)"
sudo install -Dm0644 abstract-remote.desktop /usr/share/applications/abstract-remote.desktop
echo "Installed. Log out and back in for input permission, then run rd-linux -gui."
echo "For the staging Wisp relay, run rd-linux -gui -relay."
