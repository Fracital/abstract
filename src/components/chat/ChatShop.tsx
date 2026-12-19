import { Check, Coins, Gift, Palette, Sparkles, Star, Tag } from 'lucide-react'
import { useMemo, useState, type CSSProperties } from 'react'
import {
  canClaimDaily,
  findItem,
  KIND_LABELS,
  KIND_ORDER,
  MAX_EQUIPPED_TAGS,
  SHOP_CATALOG,
  shopActions,
  useShopStore,
  type ItemKind,
  type ShopItem,
} from './shopData'
import type { ChatUser } from './api'
import './shop.css'

type Tab = 'all' | 'owned' | ItemKind

const KIND_ICONS: Record<ItemKind, React.ReactNode> = {
  avatar_decoration: <Sparkles size={14} />,
  profile_effect: <Star size={14} />,
  username_color: <Palette size={14} />,
  name_tag: <Tag size={14} />,
}

function isEquipped(item: ShopItem, eq: ReturnType<typeof useShopStore>['equipped']) {
  return item.kind === 'name_tag' ? eq.name_tag.includes(item.id) : eq[item.kind] === item.id
}

export function ChatShop({ user }: { user: ChatUser | null }) {
  const shop = useShopStore()
  const [tab, setTab] = useState<Tab>('all')
  const [notice, setNotice] = useState('')
  const dailyReady = canClaimDaily(shop)

  const name = user?.username || 'you'
  const dec = findItem(shop.equipped.avatar_decoration)
  const fx = findItem(shop.equipped.profile_effect)
  const col = findItem(shop.equipped.username_color)
  const tags = shop.equipped.name_tag.map(findItem).filter(Boolean) as ShopItem[]

  const visible = useMemo(() => {
    if (tab === 'all') return SHOP_CATALOG
    if (tab === 'owned') return SHOP_CATALOG.filter(i => shop.owned.includes(i.id))
    return SHOP_CATALOG.filter(i => i.kind === tab)
  }, [tab, shop.owned])

  const nameStyle: CSSProperties | undefined = col
    ? col.gradient
      ? { backgroundImage: col.gradient, WebkitBackgroundClip: 'text', color: 'transparent' }
      : { color: col.value }
    : undefined

  return (
    <div className="shop-view">
      <header className="chat-heading">
        <div>
          <h1>Shop</h1>
          <p className="shop-sub">Customize your profile. Earn +5 coins per message.</p>
        </div>
        <div className="shop-wallet-bar">
          <span className="shop-coins">
            <Coins size={15} />
            <strong>{shop.coins.toLocaleString()}</strong>
          </span>
          <button
            type="button"
            className="chat-action"
            disabled={!dailyReady}
            onClick={() => {
              if (shopActions.claimDaily()) setNotice('Claimed +100 daily coins!')
            }}
          >
            <Gift size={15} />
            {dailyReady ? 'Daily +100' : 'Claimed'}
          </button>
        </div>
      </header>

      {/* Live Preview Card */}
      <div className={`shop-preview ${fx ? `shop-fx--${fx.value}` : ''}`}>
        <div className={`shop-avatar-wrap ${dec ? `shop-dec--${dec.value}` : ''}`}>
          <span className="chat-avatar shop-preview-avatar">{name.slice(0, 2).toUpperCase()}</span>
        </div>
        <div className="shop-preview-meta">
          <div className="shop-preview-name">
            <strong style={nameStyle}>{name}</strong>
            {tags.map(t => (
              <span key={t.id} className="shop-tag">{t.value}</span>
            ))}
          </div>
          <small>
            Live preview · {tags.length}/{MAX_EQUIPPED_TAGS} tags equipped
          </small>
        </div>
      </div>

      {notice && <p className="shop-notice" role="status">{notice}</p>}

      <div className="chat-switches shop-tabs" role="tablist" aria-label="Shop categories">
        <button type="button" aria-pressed={tab === 'all'} onClick={() => setTab('all')}>All</button>
        {KIND_ORDER.map(k => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {KIND_ICONS[k]}
            {KIND_LABELS[k]}
          </button>
        ))}
        <button type="button" aria-pressed={tab === 'owned'} onClick={() => setTab('owned')}>
          Owned ({shop.owned.length})
        </button>
      </div>

      {visible.length === 0 ? (
        <p className="chat-empty">You don’t own any items yet. Pick something above!</p>
      ) : (
        <div className="shop-grid">
          {visible.map(item => {
            const owned = shop.owned.includes(item.id)
            const worn = isEquipped(item, shop.equipped)
            return (
              <article key={item.id} className={`shop-card ${worn ? 'shop-card--worn' : ''}`}>
                <div className={`shop-card__stage ${item.kind === 'profile_effect' ? `shop-fx--${item.value}` : ''}`}>
                  {item.kind === 'avatar_decoration' && (
                    <div className={`shop-avatar-wrap shop-dec--${item.value}`}>
                      <span className="chat-avatar shop-preview-avatar">{name.slice(0, 1).toUpperCase()}</span>
                    </div>
                  )}
                  {item.kind === 'profile_effect' && (
                    <span className="shop-card__fx-label">{item.name}</span>
                  )}
                  {item.kind === 'username_color' && (
                    <span
                      className="shop-card__name-sample"
                      style={item.gradient ? { backgroundImage: item.gradient, WebkitBackgroundClip: 'text', color: 'transparent' } : { color: item.value }}
                    >
                      @{name}
                    </span>
                  )}
                  {item.kind === 'name_tag' && (
                    <span className="shop-tag shop-tag--lg">{item.value}</span>
                  )}
                </div>

                <div className="shop-card__info">
                  <strong>{item.name}</strong>
                  <small>{item.sub}</small>
                </div>

                <div className="shop-card__foot">
                  {owned ? (
                    <button
                      type="button"
                      className={worn ? 'chat-action' : 'chat-text-btn shop-btn-full'}
                      onClick={() => shopActions.toggleEquip(item.id)}
                    >
                      {worn && <Check size={14} />}
                      {worn ? 'Equipped' : 'Equip'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="chat-action shop-btn-full"
                      disabled={shop.coins < item.price}
                      onClick={() => {
                        const err = shopActions.buy(item.id)
                        setNotice(err ?? `Purchased ${item.name}!`)
                      }}
                    >
                      <Coins size={13} />
                      {item.price}
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <footer className="shop-credit">
        Shop & cosmetics inspired by{' '}
        <a href="https://github.com/x8rr/cherri-v3" target="_blank" rel="noopener noreferrer">
          x8rr/cherri-v3
        </a>
        .
      </footer>
    </div>
  )
}
