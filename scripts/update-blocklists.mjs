// Refreshes the bundled WAF snapshot (api/waf-data) from FOSS IP reputation feeds.
import { mkdirSync, writeFileSync } from 'node:fs'
const feeds = {
  firehol_level1: 'https://raw.githubusercontent.com/firehol/blocklist-ipsets/master/firehol_level1.netset',
  spamhaus_drop: 'https://www.spamhaus.org/drop/drop.txt',
  feodo_c2: 'https://feodotracker.abuse.ch/downloads/ipblocklist.txt',
  tor_exits: 'https://check.torproject.org/torbulkexitlist',
  blocklist_de: 'https://lists.blocklist.de/lists/all.txt',
  ipsum_l3: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt',
}
mkdirSync('api/waf-data', { recursive: true })
for (const [name, url] of Object.entries(feeds)) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) })
    if (!r.ok) throw new Error(String(r.status))
    const text = (await r.text()).trimEnd().split(/\r?\n/).map((line) => line.trimEnd()).join('\n')
    writeFileSync(`api/waf-data/${name}.txt`, `${text}\n`)
    console.log('ok  ', name)
  } catch (e) {
    console.log('fail', name, e.message)
  }
}
