#!/usr/bin/env bash
# Full React + Node API deployment. Requires az, node (24+), npm, python3, ssh.
# First deployment: ./scripts/deploy-azure.sh --import-from root@abstract
# Redeploy: ./scripts/deploy-azure.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SUBSCRIPTION=${AZURE_SUBSCRIPTION_ID:-23c8f7d0-803b-444c-8428-5ef1d6b37a7c}
GROUP=${AZURE_RESOURCE_GROUP:-abstractsvg-rg}
APP=${AZURE_APP_NAME:-abstract-full-23c8f7d0}
PLAN=${AZURE_PLAN_NAME:-abstract-full-plan}
LOCATION=${AZURE_LOCATION:-eastus}
IMPORT_FROM=''
if [[ ${1:-} == --import-from && -n ${2:-} ]]; then IMPORT_FROM=$2; shift 2; fi
[[ $# == 0 ]] || { echo 'Usage: deploy-azure.sh [--import-from SSH_HOST]' >&2; exit 2; }
for tool in az node npm python3; do command -v "$tool" >/dev/null; done
STAGE=$(mktemp -d)
chmod 700 "$STAGE"
trap 'rm -rf "$STAGE"' EXIT
export STAGE
npm ci
npm run build
mkdir -p "$STAGE/app/scripts"
cp -R dist server sdk blox "$STAGE/app/"
cp package.json package-lock.json "$STAGE/app/"
cp scripts/azure-start.sh "$STAGE/app/scripts/"
if [[ -n "$IMPORT_FROM" ]]; then
  # SQLite's online backup includes committed WAL entries without stopping production.
  ssh "$IMPORT_FROM" "python3 -" <<'PY'
import sqlite3, tempfile, pathlib, json, tarfile, sys
with tempfile.TemporaryDirectory() as d:
    out=pathlib.Path(d)
    src=sqlite3.connect('file:/opt/abstract/data/chat.db?mode=ro',uri=True)
    dst=sqlite3.connect(out/'chat.db')
    src.backup(dst); dst.close(); src.close()
    with tarfile.open(fileobj=sys.stdout.buffer,mode='w|') as tar:
        tar.add(out/'chat.db',arcname='chat.db')
        for name in ['ai-user-token-usage.json','updates.json']:
            p=pathlib.Path('/opt/abstract/data')/name
            if p.exists(): tar.add(p,arcname=name)
PY
fi > "$STAGE/seed.tar"
if [[ -n "$IMPORT_FROM" ]]; then
  mkdir -p "$STAGE/app/_seed"
  tar -xf "$STAGE/seed.tar" -C "$STAGE/app/_seed"
  ssh "$IMPORT_FROM" 'cat /opt/abstract/.env.local' > "$STAGE/import.env"
fi
azx() { az "$@" --subscription "$SUBSCRIPTION" --only-show-errors; }
azx provider register --namespace Microsoft.Web -o none
azx group create --name "$GROUP" --location "$LOCATION" -o none
if ! azx appservice plan show -g "$GROUP" -n "$PLAN" -o none 2>/dev/null; then
  azx appservice plan create -g "$GROUP" -n "$PLAN" --is-linux --sku B1 --location "$LOCATION" -o none
fi
if ! azx webapp show -g "$GROUP" -n "$APP" -o none 2>/dev/null; then
  azx webapp create -g "$GROUP" -p "$PLAN" -n "$APP" --runtime 'NODE:24-lts' -o none
fi
HOST=$(azx webapp show -g "$GROUP" -n "$APP" --query defaultHostName -o tsv)
export HOST
node --input-type=module <<'JS'
import fs from 'node:fs'; import {parseEnv} from 'node:util';
const dir=process.env.STAGE;
const imported=fs.existsSync(dir+'/import.env')?parseEnv(fs.readFileSync(dir+'/import.env','utf8')):{};
// Machine-specific paths cannot be carried over to Azure.
for(const key of ['PORT','CHAT_DB_PATH','ai_usage_file','updates_file'])delete imported[key];
const settings={...imported,SCM_DO_BUILD_DURING_DEPLOYMENT:'true',ENABLE_ORYX_BUILD:'true',
  CHAT_PUBLIC_URL:'https://'+process.env.HOST,CHAT_SQLITE_JOURNAL_MODE:'DELETE',
  CHAT_DB_PATH:'/home/abstract-data/chat.db',ai_usage_file:'/home/abstract-data/ai-user-token-usage.json',
  updates_file:'/home/abstract-data/updates.json',WEBSITES_ENABLE_APP_SERVICE_STORAGE:'true'};
fs.writeFileSync(dir+'/settings.json',JSON.stringify(settings),{mode:0o600});
JS
azx webapp config appsettings set -g "$GROUP" -n "$APP" --settings "@$STAGE/settings.json" -o none
azx webapp config set -g "$GROUP" -n "$APP" --always-on true --web-sockets-enabled true --startup-file 'bash scripts/azure-start.sh' -o none
azx webapp update -g "$GROUP" -n "$APP" --https-only true -o none
# Build locally; Azure restores Linux dependencies without running another frontend build.
python3 - <<'PY'
import os,json,pathlib,zipfile
stage=pathlib.Path(os.environ['STAGE'])
p=stage/'app/package.json'; pkg=json.loads(p.read_text())
pkg['engines']={'node':'24.x'}
pkg['scripts']={'start':'bash scripts/azure-start.sh','build':'echo Frontend already built'}
p.write_text(json.dumps(pkg))
with zipfile.ZipFile(stage/'app.zip','w',zipfile.ZIP_DEFLATED) as z:
    for p in (stage/'app').rglob('*'):
        if p.is_file(): z.write(p,p.relative_to(stage/'app'))
PY
azx webapp deploy -g "$GROUP" -n "$APP" --src-path "$STAGE/app.zip" --type zip --timeout 600000 -o none
python3 - <<'PY'
import os,urllib.request,json
base='https://'+os.environ['HOST']
with urllib.request.urlopen(base,timeout=60) as r:
    assert b'id="root"' in r.read(), 'React shell not served'
with urllib.request.urlopen(base+'/api/chat/me',timeout=60) as r:
    assert r.headers.get_content_type()=='application/json'
    assert 'profile' in json.load(r), 'Chat API not served'
print('Verified frontend and chat API:',base)
PY
printf '\nDeployed: https://%s\n' "$HOST"
