(function (root) {
  "use strict";

  const DB_NAME = "sci-ruvelon-edl";
  const DB_VERSION = 1;
  const STORE_VISITS = "visits";
  const STORE_PHOTOS = "photos";
  const STORE_SETTINGS = "settings";
  const BUCKET = "sci-ruvelon-edl";
  let ownerId = "";
  let enabled = false;
  let database;

  const id = () => crypto.randomUUID();
  const now = () => new Date().toISOString();
  const clone = (value) => structuredClone(value);
  const scoreItems = ["Plafond", "Murs", "Sol", "Porte", "Fenêtres", "Volets et stores", "Électricité", "Chauffage", "Propreté générale"];

  function openDb() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_VISITS)) db.createObjectStore(STORE_VISITS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
          const photos = db.createObjectStore(STORE_PHOTOS, { keyPath: "id" });
          photos.createIndex("visit_id", "visit_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Stockage local indisponible."));
      request.onblocked = () => reject(new Error("Fermez les autres fenêtres SCI RUVELON puis réessayez."));
    });
    return database;
  }

  async function transaction(storeName, mode, action) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      try { result = action(store); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result && result.result);
      tx.onerror = () => reject(tx.error || new Error("Enregistrement local impossible."));
      tx.onabort = () => reject(tx.error || new Error("Enregistrement local interrompu."));
    });
  }

  async function get(storeName, key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(storeName, "readonly").objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async function all(storeName) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  function assertReady() {
    if (!ownerId || !enabled) throw new Error("Activez d’abord le mode terrain sur cet appareil.");
  }

  function validateDraft(visit) {
    if (!visit || visit.owner_id !== ownerId) throw new Error("Ce dossier appartient à un autre compte.");
    if (visit.locked || visit.status === "Signé" || visit.status === "Clôturé" || visit.status === "Archivé") {
      throw new Error("Un état des lieux signé ou clôturé ne peut plus être modifié.");
    }
  }

  async function initialize(authUserId, canUse) {
    ownerId = String(authUserId || "");
    if (!ownerId || !canUse) { enabled = false; return false; }
    await openDb();
    const setting = await get(STORE_SETTINGS, `terrain:${ownerId}`);
    enabled = !!setting?.enabled;
    return enabled;
  }

  async function cacheUserContext(profile) {
    assertReady();
    const safeProfile = { nom: String(profile?.nom || "Utilisateur"), role: String(profile?.role || ""), actif: !!profile?.actif };
    await transaction(STORE_SETTINGS, "readwrite", (store) => store.put({ key: `context:${ownerId}`, profile: safeProfile, saved_at: now() }));
  }

  async function restoreUserContext(authUserId) {
    if (!authUserId || String(authUserId) !== ownerId) return null;
    const setting = await get(STORE_SETTINGS, `terrain:${ownerId}`);
    const cached = await get(STORE_SETTINGS, `context:${ownerId}`);
    if (!setting?.enabled || !cached?.profile || Date.now() - Date.parse(cached.saved_at) > 12 * 60 * 60 * 1000) return null;
    return cached.profile;
  }

  async function setEnabled(value, canUse) {
    if (!ownerId || !canUse) throw new Error("Activation réservée à un compte administrateur authentifié.");
    const next = !!value;
    await transaction(STORE_SETTINGS, "readwrite", (store) => store.put({ key: `terrain:${ownerId}`, enabled: next, updated_at: now() }));
    enabled = next;
    return enabled;
  }

  async function createVisit(snapshot) {
    assertReady();
    const visitId = id();
    const date = snapshot.date || now().slice(0, 10);
    const code = String(snapshot.local?.code_local || "LOCAL").replace(/[^a-z0-9]/gi, "_").toUpperCase();
    const visit = {
      id: visitId,
      owner_id: ownerId,
      reference: `EDL_${snapshot.type === "Sortie" ? "SORTIE" : "ENTREE"}_${code}_${date}_${visitId.slice(0, 8).toUpperCase()}`,
      type: snapshot.type === "Sortie" ? "Sortie" : "Entrée",
      date,
      status: "Brouillon",
      signature_status: "Non signé",
      sync_status: "En attente",
      version: 1,
      server_version: 0,
      photo_count: 0,
      locked: false,
      snapshot: clone(snapshot),
      rooms: [{ id: id(), name: "Pièce principale", type: "Bureau principal", checked: false,
        items: scoreItems.map((name) => ({ id: id(), name, condition: "", observation: "", functioning: "Non vérifié" })) }],
      keys: ["Clé porte principale", "Clé du local", "Clé boîte aux lettres", "Clé parties communes", "Badge", "Autre"].map((name) => ({ name, given: 0, returned: 0, reference: "", observation: "" })),
      meters: [],
      general_observations: "",
      reservations: "",
      agreements: "",
      signatures: [],
      signature_outcomes: {},
      interventions: [],
      created_at: now(),
      updated_at: now()
    };
    await transaction(STORE_VISITS, "readwrite", (store) => store.add(visit));
    return visit;
  }

  async function saveVisit(visit) {
    assertReady();
    validateDraft(visit);
    const next = { ...visit, status: visit.status === "Brouillon" ? "En cours" : visit.status, version: (Number(visit.version) || 0) + 1, sync_status: "En attente", updated_at: now() };
    await transaction(STORE_VISITS, "readwrite", (store) => store.put(next));
    return next;
  }

  async function createCorrection(visitId) {
    assertReady();
    const source = await visit(visitId);
    if (!source || source.deleted_at) throw new Error("État des lieux introuvable ou supprimé.");
    const correctionId = id();
    const correction = {
      ...clone(source),
      id: correctionId,
      reference: `${source.reference}_CORR_${correctionId.slice(0, 8).toUpperCase()}`,
      status: "Brouillon",
      signature_status: "À recueillir à nouveau",
      sync_status: "En attente",
      version: 1,
      server_version: 0,
      locked: false,
      signatures: [],
      signature_outcomes: {},
      document_hash: undefined,
      signed_at_device: undefined,
      consent: false,
      supersedes_id: source.id,
      supersedes_reference: source.reference,
      correction_created_at: now(),
      photo_count: 0,
      created_at: now(),
      updated_at: now()
    };
    await transaction(STORE_VISITS, "readwrite", (store) => store.add(correction));
    const sourcePhotos = await photos(source.id);
    for (const photo of sourcePhotos) {
      const copy = { ...photo, id: id(), visit_id: correctionId, storage_key: "", sync_status: "En attente" };
      await transaction(STORE_PHOTOS, "readwrite", (store) => store.add(copy));
      correction.photo_count += 1;
    }
    if (correction.photo_count) await transaction(STORE_VISITS, "readwrite", (store) => store.put(correction));
    return correction;
  }

  async function softDeleteVisit(visitId) {
    assertReady();
    const row = await visit(visitId);
    if (!row) throw new Error("État des lieux introuvable.");
    if (row.deleted_at) return row;
    const deleted = {
      ...row,
      status_before_delete: row.status,
      status: "Supprimé",
      deleted_at: now(),
      sync_status: "En attente",
      version: (Number(row.version) || 0) + 1,
      updated_at: now()
    };
    await transaction(STORE_VISITS, "readwrite", (store) => store.put(deleted));
    return deleted;
  }

  async function restoreVisit(visitId) {
    assertReady();
    const row = await visit(visitId);
    if (!row || !row.deleted_at) throw new Error("État des lieux à restaurer introuvable.");
    const { deleted_at, status_before_delete, ...restored } = row;
    restored.status = status_before_delete || "Brouillon";
    restored.sync_status = "En attente";
    restored.version = (Number(row.version) || 0) + 1;
    restored.updated_at = now();
    await transaction(STORE_VISITS, "readwrite", (store) => store.put(restored));
    return restored;
  }

  async function visit(idValue) {
    assertReady();
    const row = await get(STORE_VISITS, idValue);
    return row?.owner_id === ownerId ? row : null;
  }

  async function visits() {
    assertReady();
    return (await all(STORE_VISITS)).filter((row) => row.owner_id === ownerId)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  async function pullFromCloud(sb) {
    assertReady();
    if (!sb || !navigator.onLine) throw new Error("Connexion Internet indisponible : les dossiers locaux sont conservés.");
    const { data, error } = await sb.from("edl_dossiers").select("id,owner_id,server_version,payload,updated_at")
      .eq("owner_id", ownerId).order("updated_at", { ascending: false });
    if (error) throw error;
    let imported = 0;
    let protectedLocal = 0;
    for (const remote of data || []) {
      if (remote.owner_id !== ownerId || !remote.payload || typeof remote.payload !== "object") continue;
      const local = await visit(remote.id);
      if (local && local.sync_status !== "Synchronisé") {
        protectedLocal += 1;
        continue;
      }
      if (local && Number(local.server_version) >= Number(remote.server_version)) continue;
      const row = {
        ...remote.payload,
        id: remote.id,
        owner_id: ownerId,
        server_version: Number(remote.server_version) || 1,
        sync_status: "Synchronisé",
        remote_saved_at: remote.updated_at || remote.payload.remote_saved_at || ""
      };
      await transaction(STORE_VISITS, "readwrite", (store) => store.put(row));
      for (const photoMeta of Array.isArray(row.photos) ? row.photos : []) {
        if (!photoMeta?.id || !photoMeta.storage_key || await get(STORE_PHOTOS, photoMeta.id)) continue;
        const { data: blob, error: photoError } = await sb.storage.from(BUCKET).download(photoMeta.storage_key);
        if (photoError) throw photoError;
        await transaction(STORE_PHOTOS, "readwrite", (store) => store.put({
          ...photoMeta,
          owner_id: ownerId,
          visit_id: row.id,
          blob,
          mime_type: photoMeta.mime_type || blob.type || "image/jpeg",
          size: blob.size,
          sync_status: "Synchronisée"
        }));
      }
      imported += 1;
    }
    return { imported, protectedLocal };
  }

  async function photos(visitId) {
    assertReady();
    return (await all(STORE_PHOTOS)).filter((row) => row.owner_id === ownerId && row.visit_id === visitId)
      .sort((a, b) => String(a.captured_at).localeCompare(String(b.captured_at)));
  }

  async function addPhoto(visitId, blob, metadata) {
    assertReady();
    const parent = await visit(visitId);
    validateDraft(parent);
    if (!(blob instanceof Blob) || !blob.size) throw new Error("Photo vide ou invalide.");
    const row = {
      id: id(), owner_id: ownerId, visit_id: visitId, blob,
      mime_type: blob.type || "image/jpeg", size: blob.size,
      captured_at: now(), element: metadata?.element || "Général",
      location: metadata?.location || "", caption: metadata?.caption || "",
      sync_status: "En attente", storage_key: ""
    };
    await transaction(STORE_PHOTOS, "readwrite", (store) => store.add(row));
    parent.photo_count = (Number(parent.photo_count) || 0) + 1;
    await transaction(STORE_VISITS, "readwrite", (store) => store.put(parent));
    return row;
  }

  async function deletePhoto(photoId) {
    assertReady();
    const photo = await get(STORE_PHOTOS, photoId);
    if (!photo || photo.owner_id !== ownerId) return false;
    const parent = await visit(photo.visit_id);
    validateDraft(parent);
    if (photo.storage_key) throw new Error("Photo déjà synchronisée : elle est conservée dans l’archive distante.");
    await transaction(STORE_PHOTOS, "readwrite", (store) => store.delete(photoId));
    parent.photo_count = Math.max(0, (Number(parent.photo_count) || 0) - 1);
    await transaction(STORE_VISITS, "readwrite", (store) => store.put(parent));
    return true;
  }

  async function finalize(visitId, consent) {
    assertReady();
    const row = await visit(visitId);
    validateDraft(row);
    if (!consent) throw new Error("Le consentement explicite au contenu est requis.");
    const roles = new Set(row.signatures.map((signature) => signature.role));
    const outcomes = row.signature_outcomes || {};
    const covered = ["bailleur", "preneur"].every((role) => roles.has(role) || ["refus", "absent", "differee"].includes(outcomes[role]));
    if (!covered) throw new Error("Pour chaque partie, enregistrez une signature réelle ou précisez refus, absence ou signature différée.");
    const allSigned = roles.has("bailleur") && roles.has("preneur");
    const final = { ...row, locked: true, status: allSigned ? "Signé" : "Clôturé", signature_status: allSigned ? "Signatures enregistrées" : "Situation de signature consignée", signed_at_device: now(), consent: true };
    const canonical = JSON.stringify({ ...final, document_hash: undefined });
    final.document_hash = await sha256(canonical);
    await transaction(STORE_VISITS, "readwrite", (store) => store.put(final));
    return final;
  }

  async function sha256(value) {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function storageEstimate() {
    if (!navigator.storage?.estimate) return { usage: 0, quota: 0 };
    return navigator.storage.estimate();
  }

  async function requestPersistence() {
    if (!navigator.storage?.persist) return false;
    return navigator.storage.persist();
  }

  async function sync(sb) {
    assertReady();
    if (!sb || !navigator.onLine) throw new Error("Connexion Internet indisponible : les dossiers restent enregistrés sur cet appareil.");
    const pending = await visits();
    let completed = 0;
    for (const local of pending) {
      if (local.sync_status === "Conflit") continue;
      const localPhotos = await photos(local.id);
      const remoteKeys = [];
      for (const photo of localPhotos) {
        let storageKey = photo.storage_key;
        if (!storageKey) {
          storageKey = `${ownerId}/${local.id}/${photo.id}.${photo.mime_type === "image/png" ? "png" : "jpg"}`;
          const { error } = await sb.storage.from(BUCKET).upload(storageKey, photo.blob, { contentType: photo.mime_type, upsert: true });
          if (error) throw error;
          photo.storage_key = storageKey;
          photo.sync_status = "Synchronisée";
          await transaction(STORE_PHOTOS, "readwrite", (store) => store.put(photo));
        }
        remoteKeys.push({ id: photo.id, storage_key: storageKey, element: photo.element, location: photo.location, caption: photo.caption, captured_at: photo.captured_at, mime_type: photo.mime_type });
      }
      const payload = { ...local, photos: remoteKeys, sync_status: "Synchronisée" };
      const { data, error } = await sb.rpc("save_edl_dossier", {
        p_id: local.id,
        p_owner_id: ownerId,
        p_expected_version: Number(local.server_version) || 0,
        p_payload: payload
      });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (result?.conflict) {
        const conflict = { ...local, sync_status: "Conflit" };
        await transaction(STORE_VISITS, "readwrite", (store) => store.put(conflict));
        continue;
      }
      if (!result?.ok) throw new Error("Le serveur n’a pas confirmé l’archivage du dossier.");
      const acknowledged = { ...local, server_version: result.server_version, sync_status: "En attente" };
      await transaction(STORE_VISITS, "readwrite", (store) => store.put(acknowledged));
      for (const intervention of local.interventions || []) {
        if (intervention.sync_status === "Synchronisée") continue;
        const work = {
          id: intervention.id,
          local_id: local.snapshot?.local?.id || null,
          titre: intervention.titre,
          description: intervention.description,
          priorite: intervention.priorite || "Normale",
          statut: "A examiner",
          entreprise: intervention.entreprise || "",
          montant_estime: Number(intervention.montant_estime) || 0,
          montant_reel: 0,
          date_prevue: intervention.date_prevue || null,
          observations: `Constat depuis ${local.reference} · Pièce : ${intervention.piece || "non précisée"} · Élément : ${intervention.element || "non précisé"} · ${intervention.observations || ""}`
        };
        const { error: workError } = await sb.from("travaux").upsert(work, { onConflict: "id" });
        if (workError) throw workError;
        intervention.sync_status = "Synchronisée";
      }
      const saved = { ...local, server_version: result.server_version, sync_status: "Synchronisé", remote_saved_at: now() };
      await transaction(STORE_VISITS, "readwrite", (store) => store.put(saved));
      completed += 1;
    }
    const pulled = await pullFromCloud(sb);
    return { completed, pending: (await visits()).filter((row) => row.sync_status !== "Synchronisé").length, imported: pulled.imported, protectedLocal: pulled.protectedLocal };
  }

  async function exportBundle(visitId) {
    const row = await visit(visitId);
    if (!row) throw new Error("Dossier introuvable.");
    const files = await photos(visitId);
    const manifest = { format: "SCI_RUVELON_EDL_BUNDLE_V1", visit: row, photos: files.map(({ blob, ...meta }) => meta) };
    return { manifest, photos: files };
  }

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[i] = value >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zipHeader(signature, size) {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, signature, true);
    return { bytes, view };
  }

  async function createArchive(bundle) {
    if (!bundle?.manifest || !Array.isArray(bundle.photos)) throw new Error("Dossier de secours invalide.");
    const manifestBlob = new Blob([JSON.stringify(bundle.manifest, null, 2)], { type: "application/json" });
    const files = [{ name: "dossier.json", blob: manifestBlob }, ...bundle.photos.map((photo, index) => {
      const extension = photo.mime_type === "image/png" ? "png" : photo.mime_type === "image/webp" ? "webp" : "jpg";
      const label = String(photo.element || "photo").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_-]+/gi, "_").slice(0, 40) || "photo";
      return { name: `photos/${String(index + 1).padStart(3, "0")}_${label}.${extension}`, blob: photo.blob };
    })];
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const file of files) {
      const name = encoder.encode(file.name);
      const size = file.blob.size;
      if (size > 0xffffffff || offset > 0xffffffff) throw new Error("Dossier trop volumineux pour l’archive de secours ZIP.");
      const crc = crc32(new Uint8Array(await file.blob.arrayBuffer()));
      const local = zipHeader(0x04034b50, 30 + name.length);
      local.view.setUint16(4, 20, true);
      local.view.setUint16(6, 0x0800, true);
      local.view.setUint16(8, 0, true);
      local.view.setUint32(14, crc, true);
      local.view.setUint32(18, size, true);
      local.view.setUint32(22, size, true);
      local.view.setUint16(26, name.length, true);
      local.view.setUint16(28, 0, true);
      localParts.push(local.bytes, name, file.blob);

      const central = zipHeader(0x02014b50, 46 + name.length);
      central.view.setUint16(4, 20, true);
      central.view.setUint16(6, 20, true);
      central.view.setUint16(8, 0x0800, true);
      central.view.setUint16(10, 0, true);
      central.view.setUint32(16, crc, true);
      central.view.setUint32(20, size, true);
      central.view.setUint32(24, size, true);
      central.view.setUint16(28, name.length, true);
      central.view.setUint32(42, offset, true);
      centralParts.push(central.bytes, name);
      offset += local.bytes.length + name.length + size;
    }
    const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
    const end = zipHeader(0x06054b50, 22);
    end.view.setUint16(8, files.length, true);
    end.view.setUint16(10, files.length, true);
    end.view.setUint32(12, centralSize, true);
    end.view.setUint32(16, offset, true);
    end.view.setUint16(20, 0, true);
    return new Blob([...localParts, ...centralParts, end.bytes], { type: "application/zip" });
  }

  const api = {
    initialize, setEnabled, isEnabled: () => enabled, cacheUserContext, restoreUserContext, createVisit, saveVisit, createCorrection, softDeleteVisit, restoreVisit, visit, visits,
    photos, addPhoto, deletePhoto, finalize, sync, pullFromCloud, storageEstimate, requestPersistence,
    exportBundle, createArchive, scoreItems, sha256,
    get ownerId() { return ownerId; },
    bucket: BUCKET
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.EdLTerrain = api;
})(typeof window !== "undefined" ? window : null);
