import './rev-ads.css'

// Three rev.iq ad slots per page. The rev.iq tag (injected server-side per host,
// see server/index.ts) fills any div whose data-ad matches a provisioned unit in
// your rev.iq catalog — so adjust these ids to your catalog's slot names.
// Mounted once in App so it renders on every page/section.
function RevAds() {
  return (
    <aside className="rev-ads" aria-label="advertisements">
      <div className="rev-ads__slot" data-ad="rev-1" />
      <div className="rev-ads__slot" data-ad="rev-2" />
      <div className="rev-ads__slot" data-ad="rev-3" />
    </aside>
  )
}

export default RevAds
