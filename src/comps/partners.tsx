import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  chatApi,
  messageOf,
  type LinkData,
  type LinkedChat,
  type LinkMapping,
  type PartnerData,
  type SharedPartner,
} from '../chat-api'
import { CheckIcon, CloseIcon, CopyIcon, LinkIcon, PlusIcon, TrashIcon } from './icons'
import { useOutside } from './popover'
import './partners.css'

type Tab = 'share' | 'link'

const REFRESH_MS = 4000
const API_PATH = '/api/chat/partner/v1'
const DOCS_PATH = '/api/chat/sdk/README.md'

const ago = (stamp: number | null, now: number) => {
  if (!stamp) return 'never'
  const seconds = Math.max(0, Math.round((now - stamp) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86_400)}d ago`
}

const STATUS_TEXT: Record<LinkedChat['status'], string> = {
  connected: 'connected',
  connecting: 'connecting…',
  error: 'error',
  off: 'off',
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1400)
      },
      () => {},
    )
  return (
    <div className="partners-copy">
      <span className="partners-copy_label">{label}</span>
      <code className="partners-copy_value">{value}</code>
      <button type="button" className="partners-icon" onClick={() => void copy()} aria-label={`copy ${label}`} title="copy">
        {copied ? <CheckIcon className="partners-icon_svg" /> : <CopyIcon className="partners-icon_svg" />}
      </button>
    </div>
  )
}

export default function PartnersPanel({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<Tab>('share')
  const [partners, setPartners] = useState<PartnerData | null>(null)
  const [links, setLinks] = useState<LinkData | null>(null)
  const [now, setNow] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState('')
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null)
  const [partnerName, setPartnerName] = useState('')
  const [partnerChannels, setPartnerChannels] = useState<string[]>([])
  const [linkUrl, setLinkUrl] = useState('')
  const [linkToken, setLinkToken] = useState('')
  const [tokenFor, setTokenFor] = useState<number | null>(null)
  const [tokenDraft, setTokenDraft] = useState('')

  useOutside(panelRef, onClose)

  useEffect(() => {
    let alive = true
    const load = () => {
      const request = tab === 'share' ? chatApi.partners().then(setPartners) : chatApi.links().then(setLinks)
      request.then(
        () => alive && setNow(Date.now()),
        (reason: unknown) => alive && setError(messageOf(reason)),
      )
    }
    load()
    const timer = window.setInterval(load, REFRESH_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [tab])

  const run = async <T,>(action: () => Promise<T>, then: (result: T) => void) => {
    setBusy(true)
    setError('')
    setArmed('')
    try {
      then(await action())
      setNow(Date.now())
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  const createPartner = (event: FormEvent) => {
    event.preventDefault()
    const name = partnerName.trim()
    void run(
      () => chatApi.createPartner(name, partnerChannels),
      (result) => {
        setPartners(result)
        setRevealed({ name, token: result.token })
        setPartnerName('')
        setPartnerChannels([])
      },
    )
  }

  const toggleShared = (partner: SharedPartner, slug: string) => {
    const channels = partner.channels.includes(slug)
      ? partner.channels.filter((item) => item !== slug)
      : [...partner.channels, slug]
    void run(() => chatApi.updatePartner(partner.id, { channels }), setPartners)
  }

  const rotate = (partner: SharedPartner) => {
    const key = `rotate-${partner.id}`
    if (armed !== key) return setArmed(key)
    void run(
      () => chatApi.newPartnerToken(partner.id),
      (result) => {
        setPartners(result)
        setRevealed({ name: partner.name, token: result.token })
      },
    )
  }

  const createLink = (event: FormEvent) => {
    event.preventDefault()
    void run(
      () => chatApi.createLink(linkUrl.trim(), linkToken.trim()),
      (result) => {
        setLinks(result)
        setLinkUrl('')
        setLinkToken('')
      },
    )
  }

  const mapChannel = (link: LinkedChat, remote: string, local: string) => {
    const channels: LinkMapping[] = link.channels.filter((item) => item.remote !== remote)
    if (local) channels.push({ remote, local })
    void run(() => chatApi.updateLink(link.id, { channels }), setLinks)
  }

  const removeLink = (link: LinkedChat) => {
    const key = `remove-${link.id}`
    if (armed !== key) return setArmed(key)
    void run(() => chatApi.removeLink(link.id), setLinks)
  }

  const saveToken = (event: FormEvent, link: LinkedChat) => {
    event.preventDefault()
    void run(
      () => chatApi.updateLink(link.id, { token: tokenDraft.trim() }),
      (result) => {
        setLinks(result)
        setTokenFor(null)
        setTokenDraft('')
      },
    )
  }

  const apiUrl = `${window.location.origin}${API_PATH}`

  const sharePane = (
    <>
      <p className="partners_intro">
        Give another site a token and it can read the channels you pick, live. It reads them from your database, and
        nothing it sends is stored here. Tokens are read-only.
      </p>

      {revealed && (
        <div className="partners-reveal" role="status">
          <p className="partners-reveal_title">
            Token for <strong>{revealed.name}</strong>. Copy it now, it won't be shown again.
          </p>
          <CopyField label="api" value={apiUrl} />
          <CopyField label="token" value={revealed.token} />
          <button type="button" className="partners-link" onClick={() => setRevealed(null)}>
            done
          </button>
        </div>
      )}

      <form className="partners-form" onSubmit={createPartner}>
        <h3 className="partners-form_title">New partner</h3>
        <input
          className="partners-input"
          value={partnerName}
          onChange={(event) => setPartnerName(event.target.value)}
          placeholder="their site's name"
          maxLength={40}
          aria-label="partner name"
        />
        {partners && partners.channels.length > 0 && (
          <div className="partners-chips" role="group" aria-label="channels to share">
            {partners.channels.map((channel) => {
              const on = partnerChannels.includes(channel.slug)
              return (
                <button
                  key={channel.slug}
                  type="button"
                  className={`partners-chip ${on ? 'partners-chip--on' : ''}`}
                  aria-pressed={on}
                  onClick={() =>
                    setPartnerChannels(on ? partnerChannels.filter((slug) => slug !== channel.slug) : [...partnerChannels, channel.slug])
                  }
                >
                  #{channel.name}
                </button>
              )
            })}
          </div>
        )}
        <button type="submit" className="partners-button" disabled={busy || !partnerName.trim()}>
          <PlusIcon className="partners-button_icon" />
          create token
        </button>
      </form>

      {partners?.partners.length === 0 && <p className="partners_empty">No partners yet.</p>}

      {partners?.partners.map((partner) => (
        <article key={partner.id} className={`partners-item ${partner.active ? '' : 'partners-item--off'}`}>
          <header className="partners-item_head">
            <span className={`partners-dot partners-dot--${partner.active ? (partner.connected ? 'connected' : 'idle') : 'off'}`} />
            <span className="partners-item_name">{partner.name}</span>
            <span className="partners-item_meta">
              {partner.active ? (partner.connected ? `${partner.connected} live` : `last seen ${ago(partner.lastUsed, now)}`) : 'disabled'}
            </span>
          </header>
          <div className="partners-chips" role="group" aria-label={`channels shared with ${partner.name}`}>
            {partners.channels.map((channel) => {
              const on = partner.channels.includes(channel.slug)
              return (
                <button
                  key={channel.slug}
                  type="button"
                  className={`partners-chip ${on ? 'partners-chip--on' : ''}`}
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => toggleShared(partner, channel.slug)}
                >
                  #{channel.name}
                </button>
              )
            })}
          </div>
          <div className="partners-item_actions">
            <button type="button" className="partners-link" disabled={busy} onClick={() => rotate(partner)}>
              {armed === `rotate-${partner.id}` ? 'click again, the old token stops working' : 'new token'}
            </button>
            <button
              type="button"
              className="partners-link"
              disabled={busy}
              onClick={() => void run(() => chatApi.updatePartner(partner.id, { active: !partner.active }), setPartners)}
            >
              {partner.active ? 'disable' : 'enable'}
            </button>
          </div>
        </article>
      ))}
    </>
  )

  const linkPane = (
    <>
      <p className="partners_intro">
        Show another site's channels inside yours. Their messages stay in their database. This server keeps only the
        latest 100 per channel in memory and never writes them to yours.
      </p>

      <form className="partners-form" onSubmit={createLink}>
        <h3 className="partners-form_title">Link a chat</h3>
        <input
          className="partners-input"
          value={linkUrl}
          onChange={(event) => setLinkUrl(event.target.value)}
          placeholder="https://their-site.com/api/chat/partner/v1"
          inputMode="url"
          aria-label="their partner api url"
        />
        <input
          className="partners-input"
          value={linkToken}
          onChange={(event) => setLinkToken(event.target.value)}
          placeholder="the token they gave you"
          autoComplete="off"
          spellCheck={false}
          aria-label="their partner token"
        />
        <button type="submit" className="partners-button" disabled={busy || !linkUrl.trim() || !linkToken.trim()}>
          <LinkIcon className="partners-button_icon" />
          {busy ? 'connecting…' : 'connect'}
        </button>
      </form>

      {links?.links.length === 0 && <p className="partners_empty">No linked chats yet.</p>}

      {links?.links.map((link) => {
        const remotes = [
          ...link.remoteChannels,
          ...link.channels
            .filter((item) => !link.remoteChannels.some((channel) => channel.slug === item.remote))
            .map((item) => ({ slug: item.remote, name: item.remote, readOnly: false })),
        ]
        const status = link.active ? link.status : 'off'
        return (
          <article key={link.id} className={`partners-item ${link.active ? '' : 'partners-item--off'}`}>
            <header className="partners-item_head">
              <span className={`partners-dot partners-dot--${status}`} />
              <span className="partners-item_name">{link.name}</span>
              <span className="partners-item_meta">{STATUS_TEXT[status]}</span>
            </header>
            <p className="partners-item_url">{link.url}</p>
            {link.error && status === 'error' && <p className="partners_error">{link.error}</p>}

            {remotes.length > 0 ? (
              <div className="partners-map">
                {link.channels.length === 0 && (
                  <p className="partners-map_hint">Pick where each channel shows up. Nothing appears until you do.</p>
                )}
                {remotes.map((channel) => {
                  const mapped = link.channels.find((item) => item.remote === channel.slug)?.local ?? ''
                  return (
                    <label key={channel.slug} className="partners-map_row">
                      <span className="partners-map_remote">#{channel.name}</span>
                      <span className="partners-map_arrow" aria-hidden="true">
                        →
                      </span>
                      <select
                        className="partners-select"
                        value={mapped}
                        disabled={busy}
                        onChange={(event) => mapChannel(link, channel.slug, event.target.value)}
                      >
                        <option value="">don't show</option>
                        {links.localChannels.map((local) => (
                          <option key={local.slug} value={local.slug}>
                            #{local.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )
                })}
              </div>
            ) : (
              link.active && <p className="partners-map_hint">Their channels show up here once it connects.</p>
            )}

            {tokenFor === link.id && (
              <form className="partners-token" onSubmit={(event) => saveToken(event, link)}>
                <input
                  className="partners-input"
                  value={tokenDraft}
                  onChange={(event) => setTokenDraft(event.target.value)}
                  placeholder="new token"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={`new token for ${link.name}`}
                />
                <button type="submit" className="partners-button" disabled={busy || !tokenDraft.trim()}>
                  save
                </button>
              </form>
            )}

            <div className="partners-item_actions">
              <button
                type="button"
                className="partners-link"
                onClick={() => {
                  setTokenFor(tokenFor === link.id ? null : link.id)
                  setTokenDraft('')
                }}
              >
                {tokenFor === link.id ? 'cancel' : 'replace token'}
              </button>
              <button
                type="button"
                className="partners-link"
                disabled={busy}
                onClick={() => void run(() => chatApi.updateLink(link.id, { active: !link.active }), setLinks)}
              >
                {link.active ? 'disable' : 'enable'}
              </button>
              <button type="button" className="partners-link partners-link--danger" disabled={busy} onClick={() => removeLink(link)}>
                <TrashIcon className="partners-link_icon" />
                {armed === `remove-${link.id}` ? 'click again to remove' : 'remove'}
              </button>
            </div>
          </article>
        )
      })}
    </>
  )

  return (
    <div className="partners-scrim">
      <div ref={panelRef} className="partners" role="dialog" aria-modal="true" aria-labelledby="partners-title">
        <header className="partners_head">
          <h2 id="partners-title" className="partners_title">
            Partners
          </h2>
          <a className="partners-link" href={DOCS_PATH} target="_blank" rel="noreferrer">
            sdk docs
          </a>
          <button type="button" className="partners-icon" onClick={onClose} aria-label="close partners">
            <CloseIcon className="partners-icon_svg" />
          </button>
        </header>

        <div className="partners-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'share'}
            className={`partners-tab ${tab === 'share' ? 'partners-tab--on' : ''}`}
            onClick={() => {
              setTab('share')
              setError('')
              setArmed('')
            }}
          >
            Sharing out
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'link'}
            className={`partners-tab ${tab === 'link' ? 'partners-tab--on' : ''}`}
            onClick={() => {
              setTab('link')
              setError('')
              setArmed('')
            }}
          >
            Linked chats
          </button>
        </div>

        <div className="partners_body">
          {error && (
            <p className="partners_error" role="alert">
              {error}
            </p>
          )}
          {tab === 'share' ? sharePane : linkPane}
        </div>
      </div>
    </div>
  )
}
