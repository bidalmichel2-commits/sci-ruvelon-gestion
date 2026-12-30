const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const EDL = require("../web/edl-terrain.js");

test("SHA-256 uses a stable browser-compatible digest", async () => {
  assert.equal(await EDL.sha256("SCI RUVELON"), "e1a883e8e0a73dac357afa847a109b10cac344b47903be51f66fa9361a1e27c1");
});

test("offline archive is a readable ZIP container with a JSON manifest", async () => {
  const zip = await EDL.createArchive({
    manifest: { format: "SCI_RUVELON_EDL_BUNDLE_V1", visit: { reference: "TEST" }, photos: [] },
    photos: [{ mime_type: "image/jpeg", element: "Mur", blob: new Blob(["photo-test"], { type: "image/jpeg" }) }]
  });
  const bytes = new Uint8Array(await zip.arrayBuffer());
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(bytes.buffer).getUint32(bytes.length - 22, true), 0x06054b50);
  const raw = Buffer.from(bytes).toString("utf8");
  assert.match(raw, /dossier\.json/);
  assert.match(raw, /photos\/001_Mur\.jpg/);
  assert.match(raw, /SCI_RUVELON_EDL_BUNDLE_V1/);
});

test("field feature stays opt-in and does not add financial-table writes", () => {
  const migration = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261228_edl_terrain_offline.sql"), "utf8");
  assert.match(migration, /create table if not exists public\.edl_dossiers/i);
  assert.match(migration, /public\.ruvelon_is_admin\(\)/);
  assert.match(migration, /owner_id = auth\.uid\(\) and public\.ruvelon_is_admin\(\)/);
  assert.doesNotMatch(migration, /delete\s+from\s+public\./i);
  assert.doesNotMatch(migration, /insert\s+into\s+public\.(loyers|paiements|charges)/i);
});

test("entry inspection exposes manual surname and first name without tenant creation", () => {
  const app = fs.readFileSync(path.join(__dirname, "../web/app.js"), "utf8");
  assert.match(app, /name="tenant_nom"/);
  assert.match(app, /name="tenant_prenom"/);
  assert.match(app, /value="a_communiquer">À communiquer · saisie manuelle/);
  assert.match(app, /values\.get\("tenant_id"\) === "a_communiquer"/);
  assert.match(app, /tenant: tenant \|\| tenantName !== "Preneur à préciser"/);
  assert.match(app, /Ces nom et prénom sont enregistrés dans l’état des lieux, sans créer de fiche locataire/);
});

test("signed visits can be corrected and deleted visits can be restored", () => {
  const app = fs.readFileSync(path.join(__dirname, "../web/app.js"), "utf8");
  const moduleSource = fs.readFileSync(path.join(__dirname, "../web/edl-terrain.js"), "utf8");
  assert.match(moduleSource, /async function createCorrection\(visitId\)/);
  assert.match(moduleSource, /supersedes_reference: source\.reference/);
  assert.match(moduleSource, /async function softDeleteVisit\(visitId\)/);
  assert.match(moduleSource, /async function restoreVisit\(visitId\)/);
  assert.match(app, /Créer une correction/);
  assert.match(app, /Restaurer/);
  assert.match(app, /updateEdlMetadata\(field, value\)/);
});

test("cloud EDL dossiers and private photos can be pulled without overwriting local work", () => {
  const app = fs.readFileSync(path.join(__dirname, "../web/app.js"), "utf8");
  const moduleSource = fs.readFileSync(path.join(__dirname, "../web/edl-terrain.js"), "utf8");
  assert.match(moduleSource, /async function pullFromCloud\(sb\)/);
  assert.match(moduleSource, /local\.sync_status !== "Synchronisé"/);
  assert.match(moduleSource, /storage\.from\(BUCKET\)\.download/);
  assert.match(app, /window\.EdLTerrain\.pullFromCloud\(sb\)/);
});
