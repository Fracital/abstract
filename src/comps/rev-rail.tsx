import './rev-rail.css'

// rev.iq fills a slot only when its data-ad value matches a provisioned unit
// in the account's catalog. These IDs are the recommended placements shown in
// the rev.iq panel (interstitial-1, anchor, video, billboard-1) — anything else
// has nothing to fill. interstitial + anchor are overlay formats that rev.iq
// positions itself, so they just need to exist in the DOM; video + billboard
// are in-page containers sized to the catalog dimensions.
function RevRail() {
  return (
    <>
      <div data-ad="interstitial-1" />
      <div data-ad="anchor" />
      <aside className="rev-rail" aria-label="advertisement">
        <div className="rev-rail__slot rev-rail__slot--video" data-ad="video" />
      </aside>
    </>
  )
}

export default RevRail
