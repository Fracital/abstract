// Domains enrolled with rev.iq. The server injects `<script src="//js.rev.iq/<host>">`
// into HTML responses for these hosts (see revTag in index.ts) and the edge maps
// `<host>/ads.txt` to `https://rev.iq/<host>/ads.txt`. Keep this list the single
// source of truth so the admin dashboard's rev.iq panel reflects what actually ships.
export const PUBLISHERS = new Set([
  'abstracteducation.loan', 'amoreeducation.cc', 'antizionistleague.org', 'arizonahealthcarecoverage.org',
  'arizonahealthcarehelp.org', 'artemata.it', 'cchealthdev.org', 'commonsensehealthcare.org',
  'communityfunduganda.org', 'dnscheleos.nl', 'edmundcheneyfoundation.org', 'estheticsbyabby.com',
  'excellencelibrary.org', 'georgiafoodforhealth.org', 'healthallianceintegratedcare.org', 'honestmechanic.org',
  'joininghandsfoundation.org', 'legacyhealthfoundation.org', 'levylovefoundation.com', 'livehealthfoundation.org',
  'magicbridgecommunity.org', 'mailfriends.org', 'mathewteachesalgebra.site', 'oneinsurancesolutions.org',
  'suki-is.best',
])

// Verified HTTP-200 RevIQ domains currently active and serving demand.
export const ACTIVE_REV_PUBLISHERS = new Set([
  'abstracteducation.loan',
  'communityfunduganda.org',
  'levylovefoundation.com',
  'livehealthfoundation.org',
  'magicbridgecommunity.org',
  'mailfriends.org',
  'mathewteachesalgebra.site',
  'oneinsurancesolutions.org',
  'suki-is.best',
])
