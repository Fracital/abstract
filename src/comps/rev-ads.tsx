import './rev-ads.css'

// The provider recognizes these two existing ad units across the application.
function RevAds() {
  return (
    <aside className="rev-ads" aria-label="advertisements">
      <div className="rev-ads__unit"><span>Advertisement</span><div className="rev-ads__slot" data-ad="left-rail-1" /></div>
      <div className="rev-ads__unit"><span>Advertisement</span><div className="rev-ads__slot" data-ad="right-rail-1" /></div>
    </aside>
  )
}

export default RevAds
