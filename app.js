(function () {
  "use strict";

  const cfg = window.SCI_RUVELON_CONFIG || {};
  const PERSONAL_VEHICLE_COST_PER_KM = 0.47;
  const REPORT_CATEGORY = "compte_rendu";
  const REPORT_NOTE_CATEGORY = "annotation_compte_rendu";
  const CONTRIBUTOR_EMAIL = "matthieu.lonchamp@gmail.com";
  const ENERGY_CATEGORY = "depense_energie";
  const ENERGY_METERS_CATEGORY = "compteurs_energie";
  const ENERGY_ENTRY_CATEGORY = "depense_energie_ligne";
  const PROPERTY_TAX_CATEGORY = "taxe_fonciere";
  const PROPERTY_TAX_BILL_CATEGORY = "taxe_fonciere_sci";
  const MAINTENANCE_BUDGET_CATEGORY = "depense_entretien";
  const ENERGY_POSTS = [
    ["eau", "Eau potable", ""],
    ["edf_communs", "EDF communs", ""],
    ["compteur_1", "Électricité · Compteur 1", "E2, E3, E5, E6 et E7"],
    ["compteur_2", "Électricité · Compteur 2", "RC4, RC5, RC6, RC7 et RC8"]
  ];
  const PDF_DATA_PREFIX = "data:application/pdf;base64,";
  const REPORT_MAX_BYTES = 3 * 1024 * 1024;
  const LEASE_MAX_BYTES = 12 * 1024 * 1024;
  const hasConfig = !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
  const sb = hasConfig ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  const tables = ["locaux", "locataires", "baux", "loyers_mensuels", "travaux", "remuneration_gerant", "declarations_comptables_gerant"];
  const state = {
    route: "dashboard",
    localDetailId: "",
    localDetailTab: "informations",
    localForecastYear: String(Number(currentMonth().slice(0, 4)) + 1),
    tenantDetailId: "",
    tenantDetailYear: String(new Date().getFullYear()),
    tenantDocuments: [],
    tenantTaxes: [],
    tenantRelatedLoading: false,
    tenantRelatedError: "",
    month: currentMonth(),
    year: String(new Date().getFullYear()),
    travauxYear: "",
    travauxStatus: "",
    travauxSearch: "",
    travauxOrigin: "",
    entretienCategorie: "",
    etudeRecherche: "",
    reportRecords: [],
    reportId: "",
    reportsLoading: false,
    reportsError: "",
    contributions: [],
    contributionsError: "",
    contributionsLoading: false,
    annualLedgers: Object.fromEntries(["energie","entretien"].map(kind=>[kind,{records:[],year:currentMonth().slice(0,4),loading:false,error:""}])),
    propertyTaxes: [],
    propertyTaxBills: [],
    propertyTaxesLoading: false,
    propertyTaxesError: "",
    propertyTaxYear: String(new Date().getFullYear()),
    annualSummaryLoading: false,
    users: [],
    usersLoading: false,
    usersError: "",
    user: null,
    profile: null,
    isAdmin: false,
    edlEnabled: false,
    edlLoading: false,
    edlVisits: [],
    edlCurrent: null,
    edlPhotos: [],
    edlCameraStream: null,
    edlCameraElement: "Général",
    edlSignatureDrawn: new Set(),
    localMode: !hasConfig,
    installPrompt: null,
    data: Object.fromEntries(tables.map((t) => [t, []]))
  };

  const $ = (sel) => document.querySelector(sel);
  const euro = (v) => `${(Number(v) || 0).toFixed(2)} EUR`;
  const today = () => new Date().toISOString().slice(0, 10);
  const monthDate = (m) => `${String(m || currentMonth()).slice(0, 7)}-01`;
  const monthEndDate = (m) => {
    const [year, month] = String(m || currentMonth()).slice(0, 7).split("-").map(Number);
    return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  };
  const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `local-${Date.now()}-${Math.random().toString(16).slice(2)}`);

  function currentMonth() {
    return new Date().toISOString().slice(0, 7);
  }

  function addMonths(date, months) {
    const d = new Date(date);
    d.setMonth(d.getMonth() + months);
    return d;
  }

  function fmtDate(v) {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return v;
    return d.toLocaleDateString("fr-FR");
  }

  function tableKey(table) {
    return `ruvelon_v3_${table}`;
  }

  function localRead(table) {
    return JSON.parse(localStorage.getItem(tableKey(table)) || "[]");
  }

  function localWrite(table, rows) {
    localStorage.setItem(tableKey(table), JSON.stringify(rows));
  }

  function withComputed(table, row) {
    const r = { ...row };
    if (table === "loyers_mensuels") {
      r.loyer_ht = money(r.loyer_ht);
      r.tva = money(r.tva);
      r.loyer_ttc = money(r.loyer_ttc);
      r.charges_mensuelles = money(r.charges_mensuelles);
      r.total_attendu = money(r.total_attendu || (r.loyer_ttc + r.charges_mensuelles));
      r.total_paye = Math.min(money(r.total_paye), r.total_attendu);
      r.solde = money(r.total_attendu - r.total_paye);
      r.paiement_controle = r.total_attendu > 0 && r.total_paye >= r.total_attendu ? true : !!r.paiement_controle;
      r.statut = r.solde <= 0 && r.total_attendu > 0 ? "Paye" : "A suivre";
      r.origine_pointage = r.origine_pointage === "excel" ? "excel" : "logiciel";
    }
    if (table === "remuneration_gerant") {
      r.annee = Number(r.annee || String(r.mois || "").slice(0, 4) || state.year);
      r.remuneration_brute_7pc = round2((Number(r.encaissements_ht) || 0) * 0.07);
      r.remuneration_apres_abattement = round2((Number(r.encaissements_ht) || 0) * 0.07 * 0.70);
      r.frais_km = round2((Number(r.km) || 0) * (Number(r.bareme_km) || 0.636));
      r.total_compte_courant = round2(
        (Number(r.encaissements_ht) || 0) * 0.07 * 0.70 +
        (Number(r.km) || 0) * (Number(r.bareme_km) || 0.636) +
        ((Number(r.prime_edl) || 0) + (Number(r.prime_responsabilite) || 0)) * 0.70 +
        (r.autres_frais_inclus_total ? (Number(r.autres_frais) || 0) : 0)
      );
    }
    return r;
  }

  function round2(v) {
    return Math.round((Number(v) || 0) * 100) / 100;
  }

  function money(v) {
    return Math.max(0, round2(v));
  }

  async function dbList(table) {
    if (!sb) {
      const rows = localRead(table).map((r) => withComputed(table, r));
      return table === "locaux" ? rows.filter((r) => r.actif !== false) : rows;
    }
    const { data, error } = await sb.from(table).select("*").order("created_at", { ascending: true });
    if (error) throw error;
    const rows = data || [];
    return table === "locaux" ? rows.filter((r) => r.actif !== false) : rows;
  }

  async function dbSave(table, payload) {
    if (!state.isAdmin) throw new Error("Lecture seule: modification non autorisee.");
    const row = withComputed(table, { ...payload });
    if (!sb) {
      const rows = localRead(table);
      if (row.id) {
        const idx = rows.findIndex((x) => x.id === row.id);
        if (idx >= 0) rows[idx] = { ...rows[idx], ...row, updated_at: new Date().toISOString() };
        else rows.push({ ...row, id: row.id || uid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      } else {
        rows.push({ ...row, id: uid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      }
      localWrite(table, rows);
      return row;
    }
    const clean = stripGenerated(table, row);
    const q = row.id
      ? sb.from(table).update(clean).eq("id", row.id).select().single()
      : sb.from(table).insert(clean).select().single();
    const { data, error } = await q;
    if (error) throw error;
    return data;
  }

  async function dbDelete(table, id, message) {
    if (!state.isAdmin) {
      toast("Lecture seule: suppression non autorisee.");
      return;
    }
    if (!confirm(message || "Supprimer cette ligne ?")) return false;
    if (!sb) {
      localWrite(table, localRead(table).filter((r) => r.id !== id));
      return true;
    }
    const { error } = await sb.from(table).delete().eq("id", id);
    if (error) throw error;
    return true;
  }

  function stripGenerated(table, row) {
    const r = { ...row };
    if (!r.id) delete r.id;
    delete r.created_at;
    delete r.updated_at;
    if (table === "loyers_mensuels") delete r.solde;
    if (table === "remuneration_gerant") {
      delete r.remuneration_brute_7pc;
      delete r.remuneration_apres_abattement;
      delete r.frais_km;
      delete r.total_compte_courant;
    }
    return r;
  }

  async function loadAll() {
    if (state.profile?.role === "tenant") {
      for (const table of ["locaux","locataires","baux","loyers_mensuels"]) state.data[table] = await dbList(table);
      state.data.travaux = [];
      state.data.remuneration_gerant = [];
      state.tenantDocuments = await dbList("documents");
      state.tenantTaxes = await dbDocumentMetadata([PROPERTY_TAX_CATEGORY]);
      return;
    }
    for (const table of tables) state.data[table] = await dbList(table);
  }

  async function loadCurrentProfile() {
    if (!sb || state.localMode) {
      state.profile = {
        email: state.user ? state.user.email : (cfg.adminEmail || "local"),
        nom: "Michel Bidal",
        role: "admin",
        actif: true
      };
      state.isAdmin = true;
      return;
    }

    const email = String(state.user ? state.user.email : "").toLowerCase();
    const { data, error } = await sb
      .from("app_users")
      .select("*")
      .eq("email", email)
      .maybeSingle();
    if (error) throw error;
    if (!data || !data.actif) throw new Error("Acces non autorise pour ce compte.");
    state.profile = data;
    state.isAdmin = data.role === "admin";
    const usersNav = document.querySelector('[data-route="utilisateurs"]');
    if (usersNav) usersNav.hidden = !canManageUsers();
  }

  function updateUserChrome() {
    const name = state.profile ? state.profile.nom : "Utilisateur";
    const role = state.isAdmin ? "Administrateur" : state.profile?.role === "tenant" ? "Espace locataire" : "Lecture seule";
    const nameEl = $("#sidebar-user-name");
    const roleEl = $("#sidebar-user-role");
    if (nameEl) nameEl.textContent = name;
    if (roleEl) roleEl.textContent = role;
    document.querySelectorAll(".app-nav button").forEach(button => {
      button.hidden = state.offlineMode
        ? button.dataset.route !== "etats-lieux"
        : state.profile?.role === "tenant"
          ? button.dataset.route !== "espace-locataire"
          : button.dataset.route === "espace-locataire" || (button.dataset.route === "utilisateurs" && !canManageUsers()) || (button.dataset.route === "etats-lieux" && (!state.isAdmin || !state.user?.id || !sb));
    });
  }

  function adminHtml(html) {
    return state.isAdmin ? html : "";
  }

  function canManageUsers() {
    return state.isAdmin && String(state.profile?.email || "").toLowerCase() === String(cfg.adminEmail || "").toLowerCase();
  }

  function tenantPortalSchemaReady() {
    return Boolean(state.profile && Object.prototype.hasOwnProperty.call(state.profile,"locataire_id"));
  }

  function canContribute() {
    return state.isAdmin || (state.profile?.actif && state.profile.role === "lecture" &&
      state.profile.email === CONTRIBUTOR_EMAIL);
  }

  function canManageContribution(row) {
    if (!row || row.report_id || !canContribute()) return false;
    return state.isAdmin || String(row.author_email || "").toLowerCase() ===
      String(state.profile?.email || "").toLowerCase();
  }

  function ensureAdminAction() {
    if (state.isAdmin) return true;
    toast("Lecture seule: action non autorisee.");
    return false;
  }

  function localLabel(table, id) {
    const row = (state.data[table] || []).find((x) => x.id === id);
    if (!row) return "";
    if (table === "locaux") return row.code_local || row.designation || "";
    if (table === "locataires") return row.raison_sociale || `${row.nom || ""} ${row.prenom || ""}`.trim();
    return row.id || "";
  }

  function tenantById(id) {
    return (state.data.locataires || []).find((tenant) => tenant.id === id) || null;
  }

  function phoneDialValue(value) {
    return String(value || "").trim().replace(/[^\d+]/g, "");
  }

  function bailTenantOptions(emptyLabel) {
    return [{ value: "", label: emptyLabel || "-" }].concat(
      (state.data.locataires || []).map((tenant) => {
        const phone = String(tenant.telephone || "").trim();
        return {
          value: tenant.id,
          label: `${localLabel("locataires", tenant.id)}${phone ? ` - ${phone}` : ""}`
        };
      })
    );
  }

  function initInstall() {
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.installPrompt = e;
      $("#install-btn").hidden = false;
    });
    $("#install-btn").addEventListener("click", async () => {
      if (state.installPrompt) {
        state.installPrompt.prompt();
        state.installPrompt = null;
      } else {
        openModal("Installer sur telephone", `
          <div class="notice info">
            iPhone : bouton Partager de Safari, puis Sur l'ecran d'accueil.<br>
            Android : menu Chrome, puis Ajouter a l'ecran d'accueil.
          </div>
        `);
      }
    });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  }

  function initAuth() {
    $("#config-warning").hidden = hasConfig;
    $("#magic-link-btn").hidden = !hasConfig;
    $("#local-preview-btn").hidden = hasConfig;

    $("#login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!sb) return showLoginMessage("La base en ligne n'est pas encore configuree. Utilisez le mode apercu local.");
      try {
        const email = $("#login-email").value.trim();
        const password = $("#login-password").value;
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        state.user = data.user;
        await startApp();
      } catch (err) {
        showLoginMessage(err.message || String(err));
      }
    });

    $("#magic-link-btn").addEventListener("click", async () => {
      try {
        const email = $("#login-email").value.trim();
        const { error } = await sb.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}` }
        });
        if (error) throw error;
        showLoginMessage("Lien envoye. Regardez votre boite mail.");
      } catch (err) {
        showLoginMessage(err.message || String(err));
      }
    });

    $("#local-preview-btn").addEventListener("click", async () => {
      state.user = { email: cfg.adminEmail || "local" };
      state.localMode = true;
      seedLocalIfEmpty();
      await startApp();
    });
  }

  async function initSession() {
    if (!sb) return;
    const qs = new URLSearchParams(window.location.search);
    if (qs.has("code")) {
      const { error } = await sb.auth.exchangeCodeForSession(window.location.href);
      if (error) throw error;
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (window.location.hash.includes("access_token")) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    if (data.session && data.session.user) {
      state.user = data.session.user;
      await startApp();
    }
  }

  async function startApp() {
    let offlineTerrainOnly = false;
    try {
      await loadCurrentProfile();
    } catch (error) {
      if (!state.user?.id || !sb) throw error;
      state.edlEnabled = await window.EdLTerrain.initialize(state.user.id, true);
      const cached = await window.EdLTerrain.restoreUserContext(state.user.id);
      if (!state.edlEnabled || !cached || cached.role !== "admin" || !cached.actif) throw error;
      state.profile = cached;
      state.isAdmin = true;
      offlineTerrainOnly = true;
    }
    if (!offlineTerrainOnly) {
      state.edlEnabled = await window.EdLTerrain.initialize(state.user?.id, state.isAdmin && !state.localMode && !!sb);
      if (state.edlEnabled) await window.EdLTerrain.cacheUserContext(state.profile);
    }
    state.offlineMode = offlineTerrainOnly;
    updateUserChrome();
    if (offlineTerrainOnly) {
      state.edlVisits = await window.EdLTerrain.visits();
      state.route = "etats-lieux";
    } else {
      try {
        await loadAll();
        await syncPointedRemuneration();
      } catch (error) {
        if (!state.edlEnabled || !state.user?.id) throw error;
        const cached = await window.EdLTerrain.restoreUserContext(state.user.id);
        if (!cached || cached.role !== "admin" || !cached.actif) throw error;
        state.offlineMode = true;
        updateUserChrome();
        state.edlVisits = await window.EdLTerrain.visits();
        state.route = "etats-lieux";
      }
    }
    if (state.profile.role === "tenant") {
      if (!state.profile.locataire_id) throw new Error("Aucun dossier locataire n’est associé à ce compte. Contactez la SCI.");
      state.route = "espace-locataire";
      state.tenantDetailId = state.profile.locataire_id;
      state.tenantRelatedLoading = false;
    } else if (!state.offlineMode) {
      state.route = "dashboard";
      state.tenantDetailId = "";
    }
    $("#login").hidden = true;
    $("#app").hidden = false;
    setupNav();
    render();
    notifyDeadlines();
  }

  function showLoginMessage(msg) {
    $("#login-message").textContent = msg;
  }

  function setupNav() {
    document.querySelectorAll(".app-nav button").forEach((btn) => {
      btn.addEventListener("click", () => App.go(btn.dataset.route));
    });
  }

  function setTitle(title) {
    $("#screen-title").textContent = title;
    document.querySelectorAll(".app-nav button").forEach((btn) => btn.classList.toggle("active", btn.dataset.route === state.route));
  }

  function render() {
    const screen = $("#screen");
    if (state.route === "espace-locataire") screen.innerHTML = renderTenantDetail();
    if (state.route === "dashboard") screen.innerHTML = renderDashboard();
    if (state.route === "synthese-annuelle") screen.innerHTML = renderAnnualSummary();
    if (state.route === "pointage") screen.innerHTML = renderPointage();
    if (state.route === "locaux") screen.innerHTML = state.localDetailId ? renderLocalDetail() : renderLocaux();
    if (state.route === "locataires") screen.innerHTML = state.tenantDetailId ? renderTenantDetail() : renderLocataires();
    if (state.route === "baux") screen.innerHTML = renderBaux();
    if (state.route === "etats-lieux") screen.innerHTML = state.edlCurrent ? renderEdlDetail() : renderEdlList();
    if (state.route === "travaux") screen.innerHTML = renderTravauxScreen();
    if (state.route === "entretien") screen.innerHTML = renderEntretien();
    if (state.route === "etudes") screen.innerHTML = renderEtudes();
    if (state.route === "remuneration") screen.innerHTML = renderRemunerationScreen();
    if (state.route === "comptes-rendus") screen.innerHTML = renderReports();
    if (state.route === "notes") screen.innerHTML = renderNotes();
    if (state.route === "utilisateurs") screen.innerHTML = renderUsers();
    if (state.route === "energie") { setTitle("Dépenses énergie"); screen.innerHTML = renderAnnualLedger("energie") + renderEnergyEntries(); }
    if (state.route === "taxes-foncieres") screen.innerHTML = renderPropertyTaxes();
    if (state.route === "plus") screen.innerHTML = renderPlus();
    if (state.route === "locaux" && !state.localDetailId) {
      const localRows = [...state.data.locaux].sort((a,b) => String(a.code_local || "").localeCompare(String(b.code_local || ""), "fr", {numeric:true}));
      bindDetailRows(".desktop-table tbody tr", localRows, "viewLocal");
      bindDetailRows(".mobile-list > .row", localRows, "viewLocal");
    }
    if (state.route === "locataires" && !state.tenantDetailId) {
      const tenantRows = [...state.data.locataires].sort((a,b) => localLabel("locataires", a.id).localeCompare(localLabel("locataires", b.id), "fr"));
      bindDetailRows(".desktop-table tbody tr", tenantRows, "viewTenant");
      bindDetailRows(".mobile-list > .row", tenantRows, "viewTenant");
    }
    if (state.route === "etats-lieux" && state.edlCurrent && !state.edlCurrent.locked) bindEdlSignatureCanvases();
  }

  function bindEdlSignatureCanvases() {
    document.querySelectorAll("canvas[data-edl-signature]").forEach((canvas) => {
      if (canvas.dataset.bound === "true") return;
      const ratio = Math.max(1, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      canvas.width = Math.round(rect.width * ratio);
      canvas.height = Math.round(170 * ratio);
      const context = canvas.getContext("2d");
      context.scale(ratio, ratio);
      context.lineWidth = 2.2;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.strokeStyle = "#17395d";
      let drawing = false;
      const point = (event) => {
        const bounds = canvas.getBoundingClientRect();
        return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      };
      canvas.addEventListener("pointerdown", (event) => {
        drawing = true;
        canvas.setPointerCapture(event.pointerId);
        const p = point(event);
        context.beginPath();
        context.moveTo(p.x, p.y);
        state.edlSignatureDrawn.add(canvas.dataset.edlSignature);
      });
      canvas.addEventListener("pointermove", (event) => {
        if (!drawing) return;
        const p = point(event);
        context.lineTo(p.x, p.y);
        context.stroke();
      });
      const end = () => { drawing = false; };
      canvas.addEventListener("pointerup", end);
      canvas.addEventListener("pointercancel", end);
      canvas.dataset.bound = "true";
    });
  }

  function bindDetailRows(selector, rows, method) {
    document.querySelectorAll(selector).forEach((element,index) => {
      const record = rows[index];
      if (!record) return;
      element.classList.add("clickable-row");
      element.tabIndex = 0;
      element.setAttribute("role","link");
      element.addEventListener("click",event => {
        if (event.target.closest("button,a,input,select,label")) return;
        App[method](record.id);
      });
      element.addEventListener("keydown",event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (event.target.closest("button,a,input,select,label")) return;
        event.preventDefault();
        App[method](record.id);
      });
    });
  }

  function getMonthRows() {
    return state.data.loyers_mensuels.filter((l) => String(l.mois || "").slice(0, 7) === state.month);
  }

  function activeBaux() {
    const firstDay = monthDate(state.month);
    const lastDay = monthEndDate(state.month);
    return state.data.baux.filter((b) =>
      b.statut === "Actif" &&
      !isSecondaryBail(b) &&
      b.date_debut <= lastDay &&
      (!b.date_fin || b.date_fin >= firstDay)
    );
  }

  function isSecondaryBail(b) {
    return String((b && b.observations) || "").includes("[LOCAL_SECONDAIRE]");
  }

  function leaseDeadlineInfo(b) {
    if (!b || b.statut !== "Actif" || !b.date_fin || isSecondaryBail(b)) return null;
    const days = daysUntil(b.date_fin);
    if (days < 0) return { level: "expired", label: "Echu", days };
    if (days <= 92) return { level: "three", label: "Moins de 3 mois", days };
    if (days <= 183) return { level: "six", label: "Entre 3 et 6 mois", days };
    return null;
  }

  function expiringBaux() {
    return state.data.baux
      .map((b) => ({ ...b, _deadline: leaseDeadlineInfo(b) }))
      .filter((b) => b._deadline)
      .sort((a, b) => String(a.date_fin).localeCompare(String(b.date_fin)));
  }

  function rentRevisionAlerts() {
    return state.data.baux
      .filter((b) => b.statut === "Actif" && b.date_prochaine_revision && !isSecondaryBail(b))
      .map((b) => ({ ...b, _revisionDays: daysUntil(b.date_prochaine_revision) }))
      .filter((b) => b._revisionDays <= 30)
      .sort((a, b) => String(a.date_prochaine_revision).localeCompare(String(b.date_prochaine_revision)));
  }

  function rentMonthsInYear(bail, year) {
    if (bail.statut !== "Actif" || isSecondaryBail(bail)) return 0;
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const startDate = String(bail.date_debut || yearStart).slice(0, 10);
    const endDate = String(bail.date_fin || yearEnd).slice(0, 10);
    if (startDate > yearEnd || (endDate < yearStart && !bail.renouvellement_auto)) return 0;

    const firstMonth = startDate > yearStart ? Number(startDate.slice(5, 7)) : 1;
    const lastMonth = bail.renouvellement_auto || endDate >= yearEnd
      ? 12
      : endDate < yearStart ? 0 : Number(endDate.slice(5, 7));
    return Math.max(0, lastMonth - firstMonth + 1);
  }

  function forecastAnnualRentHt(year) {
    return money(state.data.baux.reduce((total, bail) => {
      const months = rentMonthsInYear(bail, year);
      return total + money(bail.loyer_ht) * months;
    }, 0));
  }

  function renderAnnualRentSummary() {
    const currentYear = Number(String(state.month).slice(0, 4)) || new Date().getFullYear();
    const forecastYear = currentYear + 1;
    const totals = new Map();
    state.data.loyers_mensuels.forEach((row) => {
      const year = String(row.mois || "").slice(0, 4);
      if (!/^\d{4}$/.test(year)) return;
      totals.set(year, money((totals.get(year) || 0) + money(row.loyer_ht)));
    });
    totals.set(String(currentYear), totals.get(String(currentYear)) || 0);
    totals.set(String(forecastYear), totals.get(String(forecastYear)) || 0);

    const years = [...totals.keys()].sort((a, b) => Number(b) - Number(a));
    const rows = years.map((year) => {
      const bailTotal = forecastAnnualRentHt(Number(year));
      const forecast = Number(year) === forecastYear ? bailTotal : null;
      return `<tr><td><strong>${year}</strong>${Number(year) === forecastYear ? ` <span class="chip orange">Prévision</span>` : ""}</td>
        <td class="num"><strong>${euro(bailTotal)}</strong></td>
        <td class="num">${euro(totals.get(year))}</td>
        <td class="num">${forecast === null ? "-" : `<strong>${euro(forecast)}</strong>`}</td></tr>`;
    }).join("");
    const mobileRows = years.map((year) => {
      const bailTotal = forecastAnnualRentHt(Number(year));
      const forecast = Number(year) === forecastYear ? bailTotal : null;
      return `<div class="row"><div class="row-main"><div class="row-title">${year}${Number(year) === forecastYear ? " · Prévision" : ""}</div></div>
        <div class="chips"><span class="chip">Baux HT hors charges ${euro(bailTotal)}</span><span class="chip">Pointage saisi ${euro(totals.get(year))}</span>${forecast === null ? "" : `<span class="chip orange">Prévision HT ${euro(forecast)}</span>`}</div></div>`;
    }).join("");

    return `<div class="panel annual-rent-panel">
      <div class="panel-head"><div><h3>Récapitulatif annuel des loyers</h3><div class="table-sub">Montants HT hors charges : calcul des baux, pointages saisis et prévision N+1</div></div></div>
      <div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Année</th><th class="num">Total annuel selon les baux · HT</th><th class="num">Pointages enregistrés · HT</th><th class="num">Prévision N+1 · HT</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="list mobile-list">${mobileRows}</div>
      <div class="table-sub">Le total annuel selon les baux additionne les loyers HT mensuels sur leur période de validité et ne dépend pas du nombre de pointages saisis. Les pointages enregistrés incluent les factures suivies, payées ou non. La prévision N+1 suppose des loyers inchangés et la poursuite des renouvellements automatiques, sans vacance ni hausse.</div>
    </div>`;
  }

  function renderDashboard() {
    setTitle("Tableau de bord");
    const rows = getMonthRows();
    const expected = sum(rows, "total_attendu");
    const paid = sum(rows, "total_paye");
    const solde = Math.max(0, round2(expected - paid));
    const megDone = rows.filter((r) => r.facture_meg_faite).length;
    const payDone = rows.filter((r) => r.paiement_controle).length;
    const taux = expected ? Math.min(100, Math.round((paid / expected) * 100)) : 0;
    const baux = expiringBaux();
    const revisions = rentRevisionAlerts();
    const bauxUrgents = baux.filter((b) => b._deadline.level === "expired" || b._deadline.level === "three");
    const bauxSixMois = baux.filter((b) => b._deadline.level === "six");
    return `
      <div class="desktop-wrap grid">
        ${state.localMode ? `<div class="notice warning">Mode apercu local : les donnees restent sur cet appareil tant que la base en ligne n'est pas configuree.</div>` : ""}
        ${bauxUrgents.length ? `<div class="notice danger"><strong>${bauxUrgents.length} bail(s) urgent(s)</strong><br>Echeance depassee ou dans moins de 3 mois.</div>` : ""}
        ${bauxSixMois.length ? `<div class="notice warning"><strong>${bauxSixMois.length} bail(s) a anticiper</strong><br>Echeance comprise entre 3 et 6 mois.</div>` : ""}
        ${revisions.length ? `<div class="notice ${revisions.some((b) => b._revisionDays < 0) ? "danger" : "warning"}"><strong>${revisions.length} révision(s) de loyer à traiter</strong><br>Échéance dans les 30 jours, aujourd’hui ou dépassée.</div>` : ""}
        <div class="toolbar">
          <input type="month" value="${state.month}" onchange="App.setMonth(this.value)">
          ${adminHtml(`<button class="secondary" onclick="App.generateRents()">Preparer le mois</button>`)}
        </div>
        <div class="cards">
          <div class="card orange"><small>Factures MEG</small><strong>${megDone}/${rows.length}</strong></div>
          <div class="card green"><small>Loyers payes</small><strong>${euro(paid)}</strong></div>
          <div class="card red"><small>Reste a suivre</small><strong>${euro(solde)}</strong></div>
          <div class="card red"><small>Baux &lt; 3 mois</small><strong>${bauxUrgents.length}</strong></div>
          <div class="card orange"><small>Baux de 3 a 6 mois</small><strong>${bauxSixMois.length}</strong></div>
          <div class="card ${revisions.some((b) => b._revisionDays < 0) ? "red" : "orange"}"><small>Révisions de loyer à traiter</small><strong>${revisions.length}</strong></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Avancement paiements</h3><strong>${taux}%</strong></div>
          <div class="progress"><div style="width:${taux}%"></div></div>
          <div class="chips" style="margin-top:12px">
            <span class="chip">${euro(expected)} attendu</span>
            <span class="chip green">${payDone} paiement(s) pointes</span>
          </div>
        </div>
        ${renderAnnualRentSummary()}
        <div class="panel">
          <div class="panel-head"><h3>Routine MEG</h3></div>
          <div class="notice info">1. Je fais la facture dans MEG. 2. Je coche MEG ici. 3. Quand le virement arrive, je coche Paye.</div>
          <button class="primary" onclick="App.go('pointage')">Ouvrir le pointage</button>
        </div>
        ${renderBauxAlertPanel(baux)}
        ${renderRentRevisionAlertPanel(revisions)}
      </div>
    `;
  }

  function annualRentTotals(year) {
    let rentExpected = 0, rentActual = 0, chargesExpected = 0, chargesActual = 0;
    let paidInSoftwareTtc = 0, paidFromExcelTtc = 0;
    const activeLeases = state.data.baux.filter(b => b.date_debut && b.date_debut <= `${year}-12-31` && (!b.date_fin || b.date_fin >= `${year}-01-01`));
    for (let month = 1; month <= 12; month++) {
      const monthKey = `${year}-${String(month).padStart(2, "0")}`;
      const start = `${monthKey}-01`;
      const end = monthEndDate(monthKey);
      const pointageRows = state.data.loyers_mensuels.filter(row => String(row.mois).slice(0, 7) === monthKey);
      const coveredLeases = new Set();
      for (const row of pointageRows) {
        const rent = Number(row.loyer_ht) || 0;
        const charges = Number(row.charges_mensuelles) || 0;
        const due = Number(row.total_attendu) || Number(row.loyer_ttc) + charges;
        const paid = Math.min(due, Math.max(0, Number(row.total_paye) || 0));
        const paidRatio = due > 0 ? paid / due : 0;
        rentExpected += rent;
        rentActual += rent * paidRatio;
        chargesExpected += charges;
        chargesActual += charges * paidRatio;
        if (row.origine_pointage === "excel") paidFromExcelTtc += paid;
        else paidInSoftwareTtc += paid;
        if (row.bail_id) coveredLeases.add(row.bail_id);
        else if (row.locataire_id || row.local_id) coveredLeases.add(`${row.locataire_id || ""}|${row.local_id || ""}`);
      }
      for (const bail of activeLeases) {
        if (bail.date_debut > end || (bail.date_fin && bail.date_fin < start)) continue;
        if (coveredLeases.has(bail.id) || coveredLeases.has(`${bail.locataire_id || ""}|${bail.local_id || ""}`)) continue;
        rentExpected += Number(bail.loyer_ht) || 0;
        chargesExpected += Number(bail.charges_mensuelles) || 0;
      }
    }
    return {rentExpected:round2(rentExpected),rentActual:round2(rentActual),chargesExpected:round2(chargesExpected),chargesActual:round2(chargesActual),paidInSoftwareTtc:round2(paidInSoftwareTtc),paidFromExcelTtc:round2(paidFromExcelTtc)};
  }

  function annualSavedLedgerTotals(kind, year) {
    const record = annualByYear(kind).get(year);
    const posts = Object.values(record?.posts || {});
    const read = (field) => {
      const values = posts.map(post => post[field]).filter(value => typeof value === "number" && Number.isFinite(value));
      return values.length ? round2(values.reduce((total,value)=>total+value,0)) : null;
    };
    let forecast = read("prevision");
    let actual = read("reel");
    if (kind === "entretien") {
      const forecastTtc = posts.map(post=>maintenanceTtc(post.prevision,post.prevision_ttc)).filter(Number.isFinite);
      const actualTtc = posts.map(post=>maintenanceTtc(post.reel,post.reel_ttc)).filter(Number.isFinite);
      forecast = forecastTtc.length ? round2(forecastTtc.reduce((total,value)=>total+value,0)) : null;
      actual = actualTtc.length ? round2(actualTtc.reduce((total,value)=>total+value,0)) : null;
    }
    if (kind === "energie") {
      const extras = (state.annualLedgers.energie.entries || []).filter(row=>Number(reportDetails(row).annee)===year)
        .reduce((total,row)=>total+(Number(reportDetails(row).montant_ttc)||0),0);
      if (extras) actual = round2((actual || 0) + extras);
    }
    return {forecast,actual};
  }

  function annualWorkTotals(year) {
    let forecast = 0, actual = 0;
    let hasForecast = false, hasActual = false;
    for (const row of state.data.travaux) {
      const details = travauxDetails(row);
      if (details.rubrique === "entretien" || details.rubrique === "etude") continue;
      const cancelled = /^X\s*-|abandonn|reporté/i.test(row.statut || "");
      const plannedYear = Number(details.annee) || Number(String(row.date_prevue || "").slice(0,4));
      const actualYear = Number(String(row.date_realisation || details.date_document || "").slice(0,4)) || plannedYear;
      const estimate = Number(row.montant_estime) || Number(details.devis_ht) || 0;
      if (!cancelled && plannedYear === year && estimate > 0) {
        const cost = travauxTtc(row,"estime",estimate);
        if (cost != null) { forecast += cost; hasForecast = true; }
      }
      const realHt = Number(row.montant_reel) || 0;
      if (actualYear === year && realHt > 0) {
        const cost = travauxTtc(row,"reel",realHt);
        if (cost != null) { actual += cost; hasActual = true; }
      }
    }
    return {forecast:hasForecast?round2(forecast):null,actual:hasActual?round2(actual):null};
  }

  function annualPropertyTaxTotals(year) {
    const bill = state.propertyTaxBills.find(row=>Number(propertyTaxDetails(row).annee)===year);
    const details = bill ? propertyTaxDetails(bill) : {};
    const total = Number(details.montant_total);
    const allocations = state.propertyTaxes.filter(row=>Number(propertyTaxDetails(row).annee)===year);
    const allocationAmount = row => {
      const d = propertyTaxDetails(row);
      const explicitTtc = Number(d.montant_ttc);
      return d.montant_ttc != null && Number.isFinite(explicitTtc) ? explicitTtc : round2((Number(d.montant_ht ?? d.montant) || 0) + (Number(d.montant_tva ?? d.tva) || 0));
    };
    const allocated = allocations.reduce((sum,row)=>sum+allocationAmount(row),0);
    const paidBack = allocations.filter(row=>propertyTaxDetails(row).statut==="Payé" || propertyTaxDetails(row).payee_preneur || propertyTaxDetails(row).acquittee)
      .reduce((sum,row)=>sum+allocationAmount(row),0);
    return {
      sci:{forecast:Number.isFinite(total)?total:null,actual:details.acquittee_sci && Number.isFinite(total)?total:null},
      recovered:{forecast:allocations.length?round2(allocated):null,actual:allocations.length?round2(paidBack):null}
    };
  }

  function renderAnnualSummary() {
    setTitle("Synthèse annuelle");
    if (state.annualSummaryLoading) return '<div class="desktop-wrap"><div class="empty">Chargement de la synthèse annuelle…</div></div>';
    const year = Number(state.year) || new Date().getFullYear();
    const rent = annualRentTotals(year);
    const energy = annualSavedLedgerTotals("energie",year);
    const maintenance = annualSavedLedgerTotals("entretien",year);
    const works = annualWorkTotals(year);
    const taxes = annualPropertyTaxTotals(year);
    const rows = [
      {group:"Revenus",label:"Loyers hors charges",basis:"HT",forecast:rent.rentExpected,actual:rent.rentActual},
      {group:"Revenus",label:"Provisions de charges encaissées",basis:"selon pointage",forecast:rent.chargesExpected,actual:rent.chargesActual},
      {group:"Revenus",label:"Taxe foncière refacturée aux preneurs",basis:"TTC",forecast:taxes.recovered.forecast,actual:taxes.recovered.actual},
      {group:"Dépenses",label:"Énergie",basis:"TTC",forecast:energy.forecast,actual:energy.actual},
      {group:"Dépenses",label:"Entretien récurrent",basis:"TTC",forecast:maintenance.forecast,actual:maintenance.actual},
      {group:"Dépenses",label:"Travaux du bâtiment",basis:"TTC",forecast:works.forecast,actual:works.actual},
      {group:"Dépenses",label:"Taxe foncière payée par la SCI",basis:"TTC",forecast:taxes.sci.forecast,actual:taxes.sci.actual}
    ];
    const knownTotal = (items,field) => {
      const values = items.map(row=>row[field]).filter(value=>typeof value==="number" && Number.isFinite(value));
      return values.length ? round2(values.reduce((total,value)=>total+value,0)) : null;
    };
    const revenueRows = rows.filter(row=>row.group==="Revenus");
    const expenseRows = rows.filter(row=>row.group==="Dépenses");
    const display = value => value == null ? "—" : euro(value);
    let lastGroup = "";
    const tableRows = rows.map(row=>{
      const section = row.group!==lastGroup ? `<tr class="annual-summary-group"><th colspan="5">${row.group}</th></tr>` : "";
      lastGroup = row.group;
      const delta = row.forecast == null || row.actual == null ? null : round2(row.actual-row.forecast);
      return `${section}<tr><td><strong>${row.label}</strong></td><td>${row.basis}</td><td class="num">${display(row.forecast)}</td><td class="num">${display(row.actual)}</td><td class="num">${display(delta)}</td></tr>`;
    }).join("");
    const energyError = state.annualLedgers.energie.error;
    const maintenanceError = state.annualLedgers.entretien.error;
    const taxError = state.propertyTaxesError;
    return `<div class="desktop-wrap annual-summary">
      <div class="toolbar"><label>Année<input type="number" min="2000" max="2100" value="${year}" onchange="App.setYear(this.value)"></label></div>
      ${(energyError || maintenanceError || taxError) ? `<div class="notice warning">Certaines sources n’ont pas pu être chargées : ${escapeHtml([energyError,maintenanceError,taxError].filter(Boolean).join(" · "))}</div>` : ""}
      <section class="cards annual-summary-cards">
        <div class="card"><small>Loyers attendus · HT</small><strong>${display(rent.rentExpected)}</strong></div>
        <div class="card green"><small>Loyers pointés encaissés · HT</small><strong>${display(rent.rentActual)}</strong></div>
        <div class="card"><small>Payé pointé dans le logiciel · TTC</small><strong>${display(rent.paidInSoftwareTtc)}</strong></div>
        <div class="card"><small>Payé déclaré avant le logiciel · Excel · TTC</small><strong>${display(rent.paidFromExcelTtc)}</strong></div>
        <div class="card"><small>Dépenses prévues · TTC</small><strong>${display(knownTotal(expenseRows,"forecast"))}</strong></div>
        <div class="card orange"><small>Dépenses réelles suivies · TTC</small><strong>${display(knownTotal(expenseRows,"actual"))}</strong></div>
      </section>
      <section class="panel annual-summary-panel">
        <div class="panel-head"><div><h3>Revenus et dépenses · ${year}</h3><div class="table-sub">Prévisionnel, réel saisi et écart · les bases HT/TTC sont précisées par ligne</div></div></div>
        <div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Catégorie</th><th>Base</th><th class="num">Prévisionnel</th><th class="num">Réel</th><th class="num">Écart réel - prévisionnel</th></tr></thead><tbody>${tableRows}</tbody></table></div>
        <div class="list mobile-list">${rows.map(row=>`<div class="row"><div class="row-title">${row.group} · ${row.label}</div><div class="row-sub">Base : ${row.basis} · Prévision : ${display(row.forecast)} · Réel : ${display(row.actual)}</div></div>`).join("")}</div>
        <div class="notice info">Les paiements sont séparés selon leur origine : pointage réalisé dans le logiciel ou historique repris du fichier Excel. Les loyers HT encaissés restent calculés au prorata du total TTC payé. Énergie, entretien, travaux et taxe foncière reprennent les montants saisis dans leurs onglets. Cette synthèse est un outil de gestion, pas un état comptable officiel.</div>
      </section>
      <section class="panel annual-summary-panel"><div class="panel-head"><div><h3>Compte courant du gérant · hors dépenses décaissées</h3><div class="table-sub">Récapitulatif distinct, pour ne pas le confondre avec les charges de la SCI</div></div></div>${(()=>{const monthly=state.data.remuneration_gerant.filter(row=>Number(row.annee)===year).reduce((sum,row)=>sum+(Number(row.total_compte_courant)||0),0);const declared=state.data.declarations_comptables_gerant.find(row=>Number(row.annee)===year);return `<div class="cards"><div class="card"><small>Suivi mensuel</small><strong>${euro(monthly)}</strong></div><div class="card"><small>Frais km déclarés annuellement</small><strong>${euro(declared?.montant_frais_km)}</strong></div><div class="card green"><small>Total inscrit au compte courant</small><strong>${euro(monthly+(Number(declared?.montant_frais_km)||0))}</strong></div></div>`;})()}</section>
    </div>`;
  }

  function renderBauxAlertPanel(rows) {
    if (!rows.length) return "";
    return `
      <div class="panel">
        <div class="panel-head"><h3>Baux a echeance</h3><button class="secondary" onclick="App.requestNotifications()">Notifications</button></div>
        <div class="list">${rows.map((b) => `
          <div class="row">
            <div class="row-main">
              <div><div class="row-title">${escapeHtml(localLabel("locataires", b.locataire_id))}</div>
              <div class="row-sub">${escapeHtml(localLabel("locaux", b.local_id))} - fin ${fmtDate(b.date_fin)}</div></div>
              <span class="chip ${b._deadline.level === "six" ? "orange" : "red"}">${b._deadline.days < 0 ? `${Math.abs(b._deadline.days)} j de retard` : `${b._deadline.days} j`}</span>
            </div>
            <div class="chips"><span class="chip ${b._deadline.level === "six" ? "orange" : "red"}">${escapeHtml(b._deadline.label)}</span>${b.renouvellement_auto ? `<span class="chip green">Renouvellement auto</span>` : ""}</div>
          </div>`).join("")}</div>
      </div>`;
  }

  function renderRentRevisionAlertPanel(rows) {
    if (!rows.length) return "";
    return `<section class="panel"><div class="panel-head"><h3>Révisions de loyer à traiter</h3><button class="secondary" onclick="App.requestNotifications()">Notifications</button></div><div class="list">${rows.map((b) => {
      const late = b._revisionDays < 0;
      const timing = b._revisionDays === 0 ? "Aujourd’hui" : late ? `En retard de ${Math.abs(b._revisionDays)} jour(s)` : `Dans ${b._revisionDays} jour(s)`;
      return `<div class="row"><div class="row-main"><div><div class="row-title">${escapeHtml(localLabel("locataires", b.locataire_id))}</div><div class="row-sub">${escapeHtml(localLabel("locaux", b.local_id))} · prévue le ${escapeHtml(fmtDate(b.date_prochaine_revision))} · loyer HT actuel ${euro(b.loyer_ht)}</div></div><span class="chip ${late ? "red" : "orange"}">${timing}</span></div>${adminHtml(`<div class="actions"><button onclick="App.openBail('${escapeHtml(b.id)}')">Ouvrir le bail</button></div>`)}</div>`;
    }).join("")}</div></section>`;
  }

  function renderPointage() {
    setTitle("Pointage MEG");
    const rows = getMonthRows().sort((a, b) => pointageLabel(a).localeCompare(pointageLabel(b)));
    return `
      <div class="desktop-wrap">
        <div class="toolbar">
          <input type="month" value="${state.month}" onchange="App.setMonth(this.value)">
          ${adminHtml(`<button class="primary" onclick="App.generateRents()">Generer</button>`)}
        </div>
        <div class="panel">
          <div class="panel-head"><h3>${rows.length} ligne(s) du mois</h3>${adminHtml(`<button class="secondary" onclick="App.openLoyer()">Ajouter</button>`)}</div>
          <div class="list">${rows.length ? rows.map(renderLoyerRow).join("") : `<div class="empty">Aucun loyer pour ce mois. Utilisez Generer.</div>`}</div>
        </div>
      </div>
    `;
  }

  function pointageLabel(row) {
    return localLabel("locataires", row.locataire_id) || row.observations || "Ligne manuelle";
  }

  function renderLoyerRow(l) {
    const locataire = pointageLabel(l);
    const local = localLabel("locaux", l.local_id);
    const paidFull = Number(l.total_paye || 0) >= Number(l.total_attendu || 0) && Number(l.total_attendu || 0) > 0;
    return `
      <div class="row">
        <div class="row-main">
          <div>
            <div class="row-title">${escapeHtml(locataire)}</div>
          <div class="row-sub">${escapeHtml(local)} - HT ${euro(l.loyer_ht)} - charges ${euro(l.charges_mensuelles)} · ${l.origine_pointage === "excel" ? "Historique Excel" : "Pointé dans le logiciel"}</div>
          </div>
          <div class="row-amount">${euro(l.total_attendu)}<div class="row-sub">paye ${euro(l.total_paye)}</div></div>
        </div>
        ${state.isAdmin ? `<div class="check-line">
          <button class="check-pill ${l.facture_meg_faite ? "done" : ""}" onclick="App.toggleLoyer('${l.id}','facture_meg_faite')">MEG</button>
          <button class="check-pill ${l.paiement_controle ? "done" : ""}" onclick="App.toggleLoyer('${l.id}','paiement_controle')">${paidFull ? "Paye 100%" : "Paye"}</button>
        </div>` : `<div class="chips"><span class="chip ${l.facture_meg_faite ? "green" : ""}">MEG ${l.facture_meg_faite ? "fait" : "a faire"}</span><span class="chip ${l.paiement_controle ? "green" : "orange"}">${l.paiement_controle ? "Paye" : "A suivre"}</span></div>`}
        ${adminHtml(`<div class="actions">
          <button onclick="App.openLoyer('${l.id}')">Modifier</button>
          <button class="danger" onclick="App.deleteRow('loyers_mensuels','${l.id}')">Supprimer</button>
        </div>`)}
      </div>`;
  }

  function renderBaux() {
    setTitle("Baux");
    const rows = [...state.data.baux].sort((a, b) => String(a.date_fin || "9999").localeCompare(String(b.date_fin || "9999")));
    return `
      <div class="desktop-wrap">
        <div class="panel">
          <div class="panel-head"><h3>Baux</h3>${adminHtml(`<button class="primary" onclick="App.openBail()">Ajouter</button>`)}</div>
          <div class="list">${rows.length ? rows.map((b) => {
            const tenant = tenantById(b.locataire_id);
            const hasPdf = Boolean(leaseDocumentId(b));
            const phone = String(tenant && tenant.telephone || "").trim();
            const phoneHtml = phone
              ? `<a class="phone-link" href="tel:${escapeHtml(phoneDialValue(phone))}">Tel. ${escapeHtml(phone)}</a>`
              : `<span class="muted">Telephone non renseigne</span>`;
            return `
              <div class="row">
                <div class="row-main">
                  <div><div class="row-title">${escapeHtml(localLabel("locataires", b.locataire_id))}</div>
                  <div class="row-sub">${escapeHtml(localLabel("locaux", b.local_id))} - ${fmtDate(b.date_debut)} au ${fmtDate(b.date_fin)}</div>
                  <div class="row-contact">${phoneHtml}</div></div>
                  <span class="chip ${leaseChipClass(b)}">${escapeHtml(b.statut)}</span>
                </div>
                <div class="chips"><span class="chip green">Total TTC ${euro(loyerFromBail(b.id).total_attendu)}</span><span class="chip">Loyer TTC ${euro(loyerFromBail(b.id).loyer_ttc)}</span><span class="chip">Charges ${euro(b.charges_mensuelles)}</span><span class="chip">HT ${euro(b.loyer_ht)}</span>${isSecondaryBail(b) ? `<span class="chip">Local associe</span>` : ""}${b.renouvellement_auto ? `<span class="chip green">Renouv. auto</span>` : ""}</div>
                ${b.date_prochaine_revision ? `<div class="row-sub">Prochaine révision du loyer : ${escapeHtml(fmtDate(b.date_prochaine_revision))}</div>` : ""}
                <div class="actions">${hasPdf ? `<button onclick="App.downloadLease('${b.id}',this)">Télécharger le bail</button>` : ""}${adminHtml(`<button onclick="App.openBail('${b.id}')">Modifier</button>`)}</div>
              </div>`;
          }).join("") : `<div class="empty">Aucun bail</div>`}</div>
        </div>
      </div>`;
  }

  function leaseChipClass(b) {
    const info = leaseDeadlineInfo(b);
    if (!info) return b.statut === "Actif" ? "green" : "";
    return info.level === "six" ? "orange" : "red";
  }

  function localMonthlyTotal(local) {
    return money((Number(local.loyer_ttc) || Number(local.loyer_ht) || 0) + (Number(local.charges_mensuelles) || 0));
  }

  function tenantLeaseSummary(locataireId) {
    const rows = state.data.baux.filter((b) => b.locataire_id === locataireId && !["Archive", "Resilie"].includes(b.statut));
    const primary = rows.filter((b) => !isSecondaryBail(b));
    const candidates = primary.length ? primary : rows;
    // A renewal replaces the prior lease for the same local in this summary.
    const latestByLocal = new Map();
    candidates.forEach((b) => {
      const key = b.local_id || `sans-local:${b.id}`;
      const previous = latestByLocal.get(key);
      if (!previous || String(b.date_debut || "").localeCompare(String(previous.date_debut || "")) > 0) {
        latestByLocal.set(key, b);
      }
    });
    const amountRows = [...latestByLocal.values()];
    const localIds = [...new Set(rows.map((b) => b.local_id).filter(Boolean))];
    const datesDebut = amountRows.map((b) => b.date_debut).filter(Boolean).sort();
    const datesFin = amountRows.map((b) => b.date_fin).filter(Boolean).sort();
    return {
      rows: amountRows,
      locaux: localIds.map((id) => localLabel("locaux", id)).filter(Boolean),
      dateDebut: datesDebut[0] || "",
      dateFin: datesFin[datesFin.length - 1] || "",
      loyerHt: sum(amountRows, "loyer_ht"),
      loyerTtc: round2(amountRows.reduce((total, b) => total + loyerFromBail(b.id).loyer_ttc, 0)),
      charges: sum(amountRows, "charges_mensuelles"),
      renouvellementAuto: amountRows.some((b) => b.renouvellement_auto)
    };
  }

  function renderLocaux() {
    setTitle("Locaux");
    const rows = [...state.data.locaux].sort((a, b) => String(a.code_local || "").localeCompare(String(b.code_local || ""), "fr", { numeric: true }));
    return `
      <div class="desktop-wrap">
        <div class="panel">
          <div class="panel-head"><h3>${rows.length} locaux et emplacements</h3>${adminHtml(`<button class="primary" onclick="App.openLocal()">Ajouter</button>`)}</div>
          <div class="table-wrap desktop-table">
            <table class="data-table">
              <thead><tr><th>Numero</th><th>Designation</th><th>Niveau</th><th>Surface</th><th>Statut</th><th class="num">Loyer HT</th><th class="num">Charges</th><th class="num">Total</th><th></th></tr></thead>
              <tbody>${rows.map((l) => `<tr>
                <td><button class="local-open-link" onclick="App.viewLocal('${escapeHtml(l.id)}')"><strong>${escapeHtml(l.code_local)}</strong></button></td>
                <td>${escapeHtml(l.designation || "")}</td>
                <td>${escapeHtml(l.niveau || "")}</td>
                <td>${Number(l.surface_m2 || 0).toFixed(2)} m2</td>
                <td><span class="chip ${l.statut === "Loue" ? "green" : l.statut === "Disponible" ? "orange" : ""}">${escapeHtml(l.statut)}</span></td>
                <td class="num">${euro(l.loyer_ht)}</td><td class="num">${euro(l.charges_mensuelles)}</td><td class="num"><strong>${euro(localMonthlyTotal(l))}</strong></td>
                <td>${adminHtml(`<button class="table-action" onclick="App.openLocal('${l.id}')">Modifier</button>`)}</td>
              </tr>`).join("")}</tbody>
            </table>
          </div>
          <div class="list mobile-list">${rows.length ? rows.map((l) => `
            <div class="row">
              <div class="row-main"><div><button class="local-open-link" onclick="event.stopPropagation();App.viewLocal('${escapeHtml(l.id)}')"><span class="row-title">${escapeHtml(l.code_local)} - ${escapeHtml(l.designation)}</span></button><div class="row-sub">${escapeHtml(l.niveau || "")} - ${Number(l.surface_m2 || 0).toFixed(2)} m2</div></div><span class="chip ${l.statut === "Loue" ? "green" : "orange"}">${escapeHtml(l.statut)}</span></div>
              <div class="chips"><span class="chip">HT ${euro(l.loyer_ht)}</span><span class="chip">Charges ${euro(l.charges_mensuelles)}</span><span class="chip green">Total ${euro(localMonthlyTotal(l))}</span></div>
              ${adminHtml(`<div class="actions"><button onclick="App.openLocal('${l.id}')">Modifier</button></div>`)}
            </div>`).join("") : `<div class="empty">Aucun local</div>`}</div>
        </div>
      </div>`;
  }

  function localForecast(localId, year) {
    const linkedLeases = state.data.baux.filter(function (bail) {
      return bail.local_id === localId && rentMonthsInYear(bail, year) > 0;
    });
    const rentHt = round2(linkedLeases.reduce(function (sum, bail) {
      return sum + money(bail.loyer_ht) * rentMonthsInYear(bail, year);
    }, 0));
    const charges = round2(linkedLeases.reduce(function (sum, bail) {
      return sum + money(bail.charges_mensuelles) * rentMonthsInYear(bail, year);
    }, 0));
    const currentYear = Number(currentMonth().slice(0, 4));
    const workRows = state.data.travaux.filter(function (row) { return row.local_id === localId; });
    const costs = workRows.reduce(function (result, row) {
      const detail = travauxDetails(row);
      if (detail.rubrique === "etude") return result;
      const recurring = detail.rubrique === "entretien" &&
        entretienFrequences.includes(detail.entretien_frequence) && detail.entretien_frequence !== "Ponctuel";
      const plannedYear = workSchedule(row).annee || 0;
      const actualYear = Number(String(row.date_realisation || "").slice(0, 4)) || plannedYear;
      const actual = money(row.montant_reel);
      if (actual && actualYear === year) result.actual += actual;
      const estimate = money(detail.devis_ht) || money(row.montant_estime);
      const planned = recurring ? year >= (plannedYear || currentYear) : plannedYear === year;
      const cancelled = /abandonn|sans suite/i.test(row.statut || "");
      if (planned && !actual && !cancelled && detail.entretien_exclure_budget !== true) result.planned += estimate;
      return result;
    }, {planned: 0, actual: 0});
    return {
      rentHt: rentHt,
      charges: charges,
      totalWithCharges: round2(rentHt + charges),
      plannedCosts: round2(costs.planned),
      actualCosts: round2(costs.actual),
      leases: linkedLeases,
      works: workRows
    };
  }

  function renderLocalDetail() {
    const local = state.data.locaux.find(function (row) { return row.id === state.localDetailId; });
    if (!local) {
      state.localDetailId = "";
      return renderLocaux();
    }
    setTitle("Locaux");
    const year = Number(state.localForecastYear) || Number(currentMonth().slice(0, 4)) + 1;
    const currentYear = Number(currentMonth().slice(0, 4));
    const baux = state.data.baux.filter(function (bail) { return bail.local_id === local.id; })
      .sort(function (a, b) { return String(b.date_debut || "").localeCompare(String(a.date_debut || "")); });
    const occupants = Array.from(new Set(baux.map(function (bail) { return bail.locataire_id; }).filter(Boolean)))
      .map(function (id) { return localLabel("locataires", id); }).filter(Boolean);
    const pointages = state.data.loyers_mensuels.filter(function (row) {
      return row.local_id === local.id && String(row.mois || "").slice(0, 4) === String(year);
    });
    const pointageHt = sum(pointages, "loyer_ht");
    const pointagePaye = sum(pointages, "total_paye");
    const forecast = localForecast(local.id, year);
    const yearOptions = [currentYear, currentYear + 1].map(function (item) {
      return '<option value="' + item + '" ' + (item === year ? "selected" : "") + '>' + item + '</option>';
    }).join("");
    const field = function (label, value) {
      return '<div class="local-detail-item"><span>' + label + '</span><strong>' + (value || "—") + '</strong></div>';
    };
    const leaseRows = baux.length ? baux.map(function (bail) {
      const secondary = isSecondaryBail(bail);
      const observations = String(bail.observations || "").replace(/\[[^\]]+\]/g, "").trim();
      return '<article class="row"><div class="row-main"><div><div class="row-title">' +
        escapeHtml(localLabel("locataires", bail.locataire_id) || "Preneur non renseigné") +
        '</div><div class="row-sub">' + escapeHtml(bail.type_bail || "Bail") + ' · ' +
        (fmtDate(bail.date_debut) || "Début à préciser") + ' → ' + (fmtDate(bail.date_fin) || "Sans date de fin") +
        '</div></div><span class="chip ' + (bail.statut === "Actif" ? "green" : "") + '">' +
        escapeHtml(bail.statut || "") + '</span></div><div class="chips"><span class="chip">Loyer HT ' +
        euro(bail.loyer_ht) + '</span><span class="chip">Charges ' + euro(bail.charges_mensuelles) +
        '</span><span class="chip">Dépôt ' + euro(bail.depot_garantie) + '</span>' +
        (secondary ? '<span class="chip orange">Local secondaire · loyer porté par le bail principal</span>' : "") +
        (bail.renouvellement_auto ? '<span class="chip green">Renouvellement automatique</span>' : "") +
        '</div>' + (observations ? '<div class="row-sub">' + escapeHtml(observations) + '</div>' : "") +
        adminHtml('<div class="actions">' + (leaseDocumentId(bail) ? '<button onclick="App.downloadLease(\'' + escapeHtml(bail.id) + '\',this)">Télécharger le bail</button>' : '') + '<button onclick="App.openBail(\'' + escapeHtml(bail.id) + '\')">Modifier le bail</button></div>') +
        '</article>';
    }).join("") : '<div class="empty">Aucun bail rattaché à ce local.</div>';
    const works = state.data.travaux.filter(function (row) { return row.local_id === local.id; });
    const workRows = works.length ? works.map(function (row) {
      const detail = travauxDetails(row);
      return '<article class="row"><div class="row-main"><strong>' + escapeHtml(row.titre) +
        '</strong><span class="chip">' + escapeHtml(String(workSchedule(row).annee || "À définir")) +
        '</span></div><div class="row-sub">' + escapeHtml(row.statut || "") + '</div><div class="chips"><span class="chip">Estimation HT ' +
        euro(detail.devis_ht || row.montant_estime) + '</span>' +
        (!detail.devis_ht && !row.montant_estime && detail.budget_indique ? '<span class="chip orange">Budget à qualifier ' + euro(detail.budget_indique) + '</span>' : '') +
        (row.montant_reel ? '<span class="chip green">Réalisé HT ' + euro(row.montant_reel) + '</span>' : "") +
        '</div>' + (detail.notes ? '<div class="row-sub">' + escapeHtml(detail.notes) + '</div>' : "") + '</article>';
    }).join("") : '<div class="empty">Aucun travaux ou entretien rattaché.</div>';
    const pointageRows = pointages.length ? pointages.map(function (row) {
      return '<article class="row"><div class="row-main"><strong>' + escapeHtml(monthLabel(row.mois)) +
        '</strong><span class="chip ' + (row.facture_meg_faite ? "green" : "orange") + '">' +
        (row.facture_meg_faite ? "MEG faite" : "MEG à faire") + '</span></div><div class="chips"><span class="chip">Loyer HT ' +
        euro(row.loyer_ht) + '</span><span class="chip">Charges ' + euro(row.charges_mensuelles) +
        '</span><span class="chip">Encaissé ' + euro(row.total_paye) + '</span></div></article>';
    }).join("") : '<div class="empty">Aucun pointage enregistré pour ' + year + '.</div>';
    const plannedWorks = works.filter(function (row) {
      const detail = travauxDetails(row);
      return detail.rubrique !== "etude" && (workSchedule(row).annee === year ||
        String(row.date_realisation || "").slice(0, 4) === String(year));
    });
    const scheduledRows = plannedWorks.length ? plannedWorks.map(function (row) {
      const detail = travauxDetails(row);
      return '<article class="row"><div class="row-main"><div><div class="row-title">' +
        escapeHtml(row.titre) + '</div><div class="row-sub">' +
        escapeHtml(detail.rubrique === "entretien" ? "Entretien" : "Travaux") + ' · ' +
        escapeHtml(row.statut || "") + '</div></div><span class="chip">' +
        escapeHtml(String(workSchedule(row).annee || year)) + '</span></div><div class="chips"><span class="chip">Prévu HT ' +
        euro(detail.devis_ht || row.montant_estime) + '</span>' +
        (!detail.devis_ht && !row.montant_estime && detail.budget_indique ? '<span class="chip orange">Budget à qualifier ' + euro(detail.budget_indique) + '</span>' : '') +
        (row.montant_reel ? '<span class="chip green">Réalisé HT ' + euro(row.montant_reel) + '</span>' : "") +
        '</div></article>';
    }).join("") : '<div class="empty">Aucune opération programmée pour ' + year + ' sur ce local.</div>';
    const tabs = '<div class="local-detail-tabs" role="tablist" aria-label="Sections de la fiche local">' +
      '<button role="tab" aria-selected="' + (state.localDetailTab === "informations") + '" class="' +
      (state.localDetailTab === "informations" ? "active" : "") +
      '" onclick="App.setLocalDetailTab(\'informations\')">Informations et baux</button>' +
      '<button role="tab" aria-selected="' + (state.localDetailTab === "previsionnel") + '" class="' +
      (state.localDetailTab === "previsionnel" ? "active" : "") +
      '" onclick="App.setLocalDetailTab(\'previsionnel\')">Prévisionnel coûts / revenus</button></div>';
    const observations = '<div class="local-observations"><strong>Observations</strong><p>' +
      escapeHtml(local.observations || "Aucune observation.") + '</p></div>';
    const info = '<div class="local-detail-grid"><section class="panel"><div class="panel-head"><h3>Informations du local</h3></div>' +
      '<div class="local-detail-items">' + field("Numéro", escapeHtml(local.code_local)) +
      field("Désignation", escapeHtml(local.designation)) + field("Niveau", escapeHtml(local.niveau)) +
      field("Surface", Number(local.surface_m2 || 0).toFixed(2) + " m²") + field("Statut", escapeHtml(local.statut)) +
      field("Occupants", escapeHtml(occupants.join(", "))) + field("Loyer de référence HT", euro(local.loyer_ht)) +
      field("Charges mensuelles", euro(local.charges_mensuelles)) + field("Total local", euro(localMonthlyTotal(local))) +
      field("Dépôt de garantie", euro(local.depot_garantie)) + field("TVA loyer (%)", Number(local.tva_loyer || 0).toFixed(2)) +
      field("Régime TVA", escapeHtml(local.regime_tva)) + field("Disponible depuis", fmtDate(local.date_disponibilite)) +
      field("Local actif", local.actif === false ? "Non" : "Oui") + '</div>' + observations + '</section>' +
      '<section class="panel"><div class="panel-head"><h3>Baux et preneurs (' + baux.length + ')</h3>' +
      adminHtml('<button class="primary" onclick="App.openBail()">Ajouter un bail</button>') +
      '</div><div class="list">' + leaseRows + '</div></section>' +
      '<section class="panel"><div class="panel-head"><h3>Pointage du loyer · ' + year + '</h3><span class="chip">' +
      pointages.length + ' ligne(s)</span></div><div class="local-detail-items">' +
      field("Loyers HT enregistrés", euro(pointageHt)) + field("Montants encaissés", euro(pointagePaye)) +
      '</div><div class="list">' + pointageRows + '</div></section>' +
      '<section class="panel"><div class="panel-head"><h3>Travaux et entretien liés</h3></div><div class="list">' + workRows + '</div></section></div>';
    const forecastPanel = '<section class="panel local-forecast"><div class="panel-head"><div><h3>Prévisionnel du local</h3>' +
      '<div class="table-sub">Estimation selon les baux et opérations rattachés. Les dépenses communes non ventilées restent à part.</div></div>' +
      '<label>Année<select aria-label="Année du prévisionnel local" onchange="App.setLocalForecastYear(this.value)">' +
      yearOptions + '</select></label></div><div class="cards">' +
      '<div class="card green"><small>Revenus locatifs HT</small><strong>' + euro(forecast.rentHt) + '</strong></div>' +
      '<div class="card"><small>Charges prévues aux baux</small><strong>' + euro(forecast.charges) + '</strong></div>' +
      '<div class="card"><small>Total appelé avec charges</small><strong>' + euro(forecast.totalWithCharges) + '</strong></div>' +
      '<div class="card orange"><small>Travaux / entretien prévus HT</small><strong>' + euro(forecast.plannedCosts) + '</strong></div>' +
      '<div class="card"><small>Dépenses réalisées HT</small><strong>' + euro(forecast.actualCosts) + '</strong></div>' +
      '<div class="card"><small>Pointage enregistré HT</small><strong>' + euro(pointageHt) + '</strong></div></div>' +
      '<div class="notice info">Les baux marqués « local secondaire » sont listés mais leur loyer est porté par le bail principal. Les coûts d’énergie et autres dépenses communes ne sont pas répartis entre les locaux.</div>' +
      '<div class="panel-head"><h3>Opérations budgétées · ' + year + '</h3></div><div class="list">' + scheduledRows + '</div></section>';
    return '<div class="desktop-wrap local-detail-screen"><div class="local-detail-top">' +
      '<button class="table-action" onclick="App.backToLocaux()">← Tous les locaux</button>' +
      adminHtml('<button class="secondary" onclick="App.openLocal(\'' + escapeHtml(local.id) + '\')">Modifier le local</button>') +
      '</div><section class="panel local-detail-heading"><div><div class="eyebrow">Fiche local</div><h2>' +
      escapeHtml(local.code_local || "Local sans numéro") + '</h2><div class="table-sub">' +
      escapeHtml(local.designation || "") + '</div></div><span class="chip ' +
      (local.statut === "Loue" ? "green" : local.statut === "Disponible" ? "orange" : "") + '">' +
      escapeHtml(local.statut || "Statut à préciser") + '</span></section>' + tabs +
      (state.localDetailTab === "previsionnel" ? forecastPanel : info) + '</div>';
  }

  function renderLocataires() {
    setTitle("Locataires");
    const rows = [...state.data.locataires].sort((a, b) => localLabel("locataires", a.id).localeCompare(localLabel("locataires", b.id), "fr"));
    const summaries = new Map(rows.map((l) => [l.id, tenantLeaseSummary(l.id)]));
    return `
      <div class="desktop-wrap">
        <div class="panel">
          <div class="panel-head"><h3>${rows.length} locataires</h3>${adminHtml(`<button class="primary" onclick="App.openLocataire()">Ajouter</button>`)}</div>
          <div class="table-wrap desktop-table">
            <table class="data-table">
              <thead><tr><th>Locataire</th><th>Local(aux)</th><th>Debut du bail</th><th>Fin du bail</th><th class="num">Loyer HT</th><th class="num">Charges</th><th class="num">Total mensuel</th><th></th></tr></thead>
              <tbody>${rows.map((l) => {
                const s = summaries.get(l.id);
                return `<tr>
                  <td><strong>${escapeHtml(localLabel("locataires", l.id))}</strong><div class="table-sub">${escapeHtml(l.email || l.telephone || "")}</div></td>
                  <td>${s.locaux.length ? s.locaux.map((x) => `<span class="chip">${escapeHtml(x)}</span>`).join(" ") : `<span class="muted">Non associe</span>`}</td>
                  <td>${fmtDate(s.dateDebut) || "-"}</td><td>${fmtDate(s.dateFin) || "-"}${s.renouvellementAuto ? `<div class="table-sub">Renouvellement auto</div>` : ""}</td>
                  <td class="num">${euro(s.loyerHt)}</td><td class="num">${euro(s.charges)}</td><td class="num"><strong>${euro(s.loyerTtc + s.charges)}</strong></td>
                  <td>${adminHtml(`<button class="table-action" onclick="App.openLocataire('${l.id}')">Modifier</button>`)}</td>
                </tr>`;
              }).join("")}</tbody>
            </table>
          </div>
          <div class="list mobile-list">${rows.length ? rows.map((l) => {
            const s = summaries.get(l.id);
            return `<div class="row">
              <div class="row-main"><div><div class="row-title">${escapeHtml(localLabel("locataires", l.id))}</div><div class="row-sub">${s.locaux.length ? escapeHtml(s.locaux.join(" + ")) : "Aucun local associe"}</div></div><div class="row-amount">${euro(s.loyerTtc + s.charges)}</div></div>
              <div class="chips"><span class="chip">HT ${euro(s.loyerHt)}</span><span class="chip">Charges ${euro(s.charges)}</span>${s.renouvellementAuto ? `<span class="chip green">Renouv. auto</span>` : ""}</div>
              <div class="row-sub">Bail : ${fmtDate(s.dateDebut) || "-"} au ${fmtDate(s.dateFin) || "-"}</div>
              ${adminHtml(`<div class="actions"><button onclick="App.openLocataire('${l.id}')">Modifier</button></div>`)}
            </div>`;
          }).join("") : `<div class="empty">Aucun locataire</div>`}</div>
        </div>
      </div>`;
  }

  function renderTenantDetail() {
    const tenant = state.data.locataires.find(row => row.id === state.tenantDetailId);
    if (!tenant) {
      state.tenantDetailId = "";
      return renderLocataires();
    }
    setTitle(state.profile?.role === "tenant" ? "Mon espace" : "Locataires");
    const year = Number(state.tenantDetailYear) || Number(currentMonth().slice(0,4));
    const leases = state.data.baux.filter(row => row.locataire_id === tenant.id)
      .sort((a,b) => String(b.date_debut || "").localeCompare(String(a.date_debut || "")));
    const localRows = [...new Set(leases.map(row => row.local_id).filter(Boolean))]
      .map(id => state.data.locaux.find(local => local.id === id)).filter(Boolean);
    const summary = tenantLeaseSummary(tenant.id);
    const rents = state.data.loyers_mensuels.filter(row => row.locataire_id === tenant.id && String(row.mois || "").slice(0,4) === String(year))
      .sort((a,b) => String(b.mois || "").localeCompare(String(a.mois || "")));
    const expected = sum(rents,"total_attendu");
    const paid = sum(rents,"total_paye");
    const balance = round2(Math.max(0,expected-paid));
    const provisions = sum(rents,"charges_mensuelles");
    const leaseIds = new Set(leases.map(row => row.id));
    const localIds = new Set(leases.map(row => row.local_id).filter(Boolean));
    const docs = state.tenantDocuments.filter(row => row.locataire_id === tenant.id || leaseIds.has(row.bail_id) || localIds.has(row.local_id));
    const taxes = state.tenantTaxes.filter(row => row.locataire_id === tenant.id && Number(propertyTaxDetails(row).annee) === year);
    const taxAmount = row => {
      const d = propertyTaxDetails(row);
      return Number(d.montant_ttc ?? ((Number(d.montant_ht)||Number(d.montant)||0)+(Number(d.montant_tva)||Number(d.tva)||0))) || 0;
    };
    const taxTotal = round2(taxes.reduce((total,row) => total + taxAmount(row),0));
    const years = [...new Set([Number(currentMonth().slice(0,4)), ...state.data.loyers_mensuels
      .filter(row => row.locataire_id === tenant.id).map(row => Number(String(row.mois || "").slice(0,4))).filter(Number.isInteger)])].sort((a,b) => b-a);
    const options = years.map(item => '<option value="' + item + '" ' + (item === year ? "selected" : "") + '>' + item + '</option>').join("");
    const rentRows = rents.length ? '<div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Mois</th><th>Local</th><th class="num">Loyer HT</th><th class="num">Loyer TTC</th><th class="num">Charges</th><th class="num">Attendu TTC</th><th class="num">Réglé</th><th class="num">Solde</th><th>Facture MEG</th><th>Règlement</th></tr></thead><tbody>' +
      rents.map(row => '<tr><td>' + escapeHtml(monthLabel(row.mois)) + '</td><td>' + escapeHtml(localLabel("locaux",row.local_id) || "—") +
        '</td><td class="num">' + euro(row.loyer_ht) + '</td><td class="num">' + euro(row.loyer_ttc) + '</td><td class="num">' + euro(row.charges_mensuelles) +
        '</td><td class="num"><strong>' + euro(row.total_attendu) + '</strong></td><td class="num">' + euro(row.total_paye) + '</td><td class="num">' +
        euro(Math.max(0,Number(row.total_attendu||0)-Number(row.total_paye||0))) + '</td><td><span class="chip ' + (row.facture_meg_faite ? "green" : "orange") +
        '">' + (row.facture_meg_faite ? "Faite" : "À faire") + '</span></td><td><span class="chip ' + (row.paiement_controle ? "green" : "orange") +
        '">' + (row.paiement_controle ? "Contrôlé" : "À suivre") + '</span></td></tr>').join("") + '</tbody></table></div>' +
      '<div class="list mobile-list">' + rents.map(row => '<article class="row"><div class="row-main"><strong>' + escapeHtml(monthLabel(row.mois)) +
        ' · ' + escapeHtml(localLabel("locaux",row.local_id) || "Local") + '</strong><strong>' + euro(row.total_attendu) + ' TTC</strong></div><div class="chips"><span class="chip">HT ' +
        euro(row.loyer_ht) + '</span><span class="chip">Loyer TTC ' + euro(row.loyer_ttc) + '</span><span class="chip">Charges ' + euro(row.charges_mensuelles) +
        '</span><span class="chip">Réglé ' + euro(row.total_paye) + '</span><span class="chip">Solde ' + euro(Math.max(0,Number(row.total_attendu||0)-Number(row.total_paye||0))) +
        '</span></div><div class="chips"><span class="chip ' + (row.facture_meg_faite ? "green" : "orange") + '">MEG ' +
        (row.facture_meg_faite ? "faite" : "à faire") + '</span><span class="chip ' + (row.paiement_controle ? "green" : "orange") + '">' +
        (row.paiement_controle ? "Règlement contrôlé" : "Règlement à suivre") + '</span></div></article>').join("") + '</div>' :
      '<div class="empty">Aucun pointage enregistré pour ' + year + '.</div>';
    const leaseRows = leases.length ? leases.map(bail => '<article class="row"><div class="row-main"><div><strong>' +
      escapeHtml(localLabel("locaux",bail.local_id) || "Local non rattaché") + '</strong><div class="row-sub">' + escapeHtml(bail.type_bail || "Bail") +
      ' · ' + (fmtDate(bail.date_debut) || "Début à préciser") + ' → ' + (fmtDate(bail.date_fin) || "Sans date de fin") +
      '</div></div><span class="chip ' + (bail.statut === "Actif" ? "green" : leaseChipClass(bail)) + '">' + escapeHtml(bail.statut || "À préciser") +
      '</span></div><div class="chips"><span class="chip">Loyer HT ' + euro(bail.loyer_ht) + '</span><span class="chip">TVA ' +
      Number(bail.tva || 0).toFixed(2) + '%</span><span class="chip">Charges ' + euro(bail.charges_mensuelles) + '</span><span class="chip">Dépôt ' +
      euro(bail.depot_garantie) + '</span>' + (isSecondaryBail(bail) ? '<span class="chip orange">Local associé</span>' : "") +
      (bail.renouvellement_auto ? '<span class="chip green">Renouvellement automatique</span>' : "") + '</div>' +
      '<div class="actions">' + (leaseDocumentId(bail) ? '<button onclick="App.downloadLease(\'' + escapeHtml(bail.id) + '\',this)">Télécharger le bail</button>' : "") +
      adminHtml('<button class="table-action" onclick="App.openBail(\'' + escapeHtml(bail.id) + '\')">Modifier</button>') + '</div></article>').join("") :
      '<div class="empty">Aucun bail rattaché à ce locataire.</div>';
    const taxRows = taxes.length ? '<div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Local</th><th>Période</th><th>Base contractuelle</th><th class="num">TTC</th><th>Suivi</th><th>Transmise</th><th>Acquittée</th></tr></thead><tbody>' +
      taxes.map(row => { const d = propertyTaxDetails(row); return '<tr><td>' + escapeHtml(localLabel("locaux",row.local_id) || "—") + '</td><td>' +
        escapeHtml(fmtDate(d.periode_debut)||"—") + ' → ' + escapeHtml(fmtDate(d.periode_fin)||"—") + '</td><td>' +
        escapeHtml(d.base_contractuelle||"—") + '</td><td class="num">' + euro(taxAmount(row)) + '</td><td>' +
        escapeHtml(d.statut || (d.acquittee || d.payee_preneur ? "Payé" : d.transmise ? "Transmise" : "À facturer")) +
        '</td><td>' + (d.transmise ? "Oui" : "Non") + '</td><td>' + (d.acquittee || d.payee_preneur ? "Oui" : "Non") + '</td></tr>'; }).join("") +
      '</tbody></table></div>' : '<div class="empty">Aucune taxe foncière refacturée en ' + year + '.</div>';
    const docsRows = docs.length ? '<div class="list">' + docs.map(row => '<article class="row"><div class="row-main"><div><strong>' +
      escapeHtml(row.nom_fichier || "Document") + '</strong><div class="row-sub">' + escapeHtml(row.categorie || "Document") + ' · ' +
      escapeHtml(fmtDate(row.created_at) || "Date inconnue") + '</div></div>' +
      (row.url ? '<a class="table-action" href="' + escapeHtml(row.url) + '" target="_blank" rel="noopener">Ouvrir</a>' : "") +
      '</div>' + (row.observations ? '<div class="row-sub">' + escapeHtml(row.observations) + '</div>' : "") + '</article>').join("") + '</div>' :
      '<div class="empty">Aucun document associé hors baux.</div>';
    const unitsHtml = localRows.length ? '<section class="panel"><div class="panel-head"><h3>Locaux associés</h3></div><div class="local-detail-grid">' +
      localRows.map(local => '<article class="row"><div class="row-main"><strong>' + escapeHtml(local.code_local || "Local") + ' · ' +
        escapeHtml(local.designation || "") + '</strong><span class="chip">' + escapeHtml(local.statut || "Statut à préciser") +
        '</span></div><div class="chips"><span class="chip">' + escapeHtml(local.niveau || "Niveau non précisé") +
        '</span><span class="chip">' + Number(local.surface_m2 || 0).toFixed(2) + ' m²</span></div></article>').join("") +
      '</div></section>' : "";
    return '<div class="desktop-wrap local-detail-screen"><div class="local-detail-top">' +
      (state.profile?.role === "tenant" ? "" : '<button class="table-action" onclick="App.backToLocataires()">← Tous les locataires</button>') +
      adminHtml('<button class="secondary" onclick="App.openLocataire(\'' + escapeHtml(tenant.id) + '\')">Modifier le locataire</button>') +
      '</div><section class="panel local-detail-heading"><div><div class="eyebrow">Fiche locataire</div><h2>' + escapeHtml(localLabel("locataires",tenant.id)) +
      '</h2><div class="table-sub">' + escapeHtml(tenant.activite || tenant.type || "") + '</div></div><span class="chip ' +
      (tenant.statut === "Actif" ? "green" : "") + '">' + escapeHtml(tenant.statut || "À préciser") + '</span></section>' +
      unitsHtml +
      '<section class="panel"><div class="panel-head"><h3>Coordonnées et situation</h3></div><div class="local-detail-items">' +
      '<div class="local-detail-item"><span>Téléphone</span><strong>' + (tenant.telephone ? '<a href="tel:' + escapeHtml(phoneDialValue(tenant.telephone)) + '">' + escapeHtml(tenant.telephone) + '</a>' : "—") +
      '</strong></div><div class="local-detail-item"><span>E-mail</span><strong>' + (tenant.email ? '<a href="mailto:' + escapeHtml(tenant.email) + '">' + escapeHtml(tenant.email) + '</a>' : "—") +
      '</strong></div><div class="local-detail-item"><span>Adresse</span><strong>' + escapeHtml([tenant.adresse,tenant.code_postal,tenant.ville].filter(Boolean).join(", ") || "—") +
      '</strong></div><div class="local-detail-item"><span>Locaux</span><strong>' + escapeHtml(summary.locaux.join(" + ") || "Aucun") +
      '</strong></div><div class="local-detail-item"><span>Début du bail</span><strong>' + (fmtDate(summary.dateDebut)||"—") +
      '</strong></div><div class="local-detail-item"><span>Fin du bail</span><strong>' + (fmtDate(summary.dateFin)||"—") +
      '</strong></div><div class="local-detail-item"><span>Loyer HT</span><strong>' + euro(summary.loyerHt) + '</strong></div><div class="local-detail-item"><span>Charges mensuelles</span><strong>' +
      euro(summary.charges) + '</strong></div><div class="local-detail-item"><span>Total mensuel</span><strong>' + euro(summary.loyerTtc + summary.charges) +
      '</strong></div></div><div class="local-observations"><strong>Observations</strong><p>' + escapeHtml(tenant.observations || "Aucune observation.") + '</p></div></section>' +
      '<section class="panel"><div class="panel-head"><div><h3>Suivi factures et règlements · ' + year + '</h3><div class="table-sub">Pointage MEG et règlements</div></div><label>Année<select onchange="App.setTenantDetailYear(this.value)">' +
      options + '</select></label></div><div class="cards"><div class="card"><small>Attendu TTC</small><strong>' + euro(expected) +
      '</strong></div><div class="card green"><small>Réglé</small><strong>' + euro(paid) + '</strong></div><div class="card red"><small>Solde</small><strong>' +
      euro(balance) + '</strong></div><div class="card"><small>Provisions de charges</small><strong>' + euro(provisions) + '</strong></div></div>' + rentRows + '</section>' +
      '<section class="panel"><div class="panel-head"><h3>Baux · ' + leases.length + '</h3></div><div class="list">' + leaseRows + '</div>' +
      (docs.length || state.tenantRelatedLoading || state.tenantRelatedError ? '<div class="panel-head"><h3>Documents associés</h3></div>' +
      (state.tenantRelatedLoading ? '<div class="empty">Chargement…</div>' : state.tenantRelatedError ? '<div class="notice danger">' + escapeHtml(state.tenantRelatedError) + '</div>' : docsRows) : "") +
      '</section><section class="panel"><div class="panel-head"><div><h3>Charges suivies · ' + year +
      '</h3><div class="table-sub">Provisions pointées et taxe foncière refacturée</div></div></div><div class="toolbar"><span>Provisions : <strong>' + euro(provisions) +
      '</strong></span><span>Taxe foncière refacturée : <strong>' + euro(taxTotal) + '</strong></span></div>' +
      (state.tenantRelatedLoading ? '<div class="empty">Chargement des refacturations…</div>' : taxRows) +
      '<div class="notice info">Les dépenses communes d’eau, d’énergie et d’entretien ne sont pas ventilées automatiquement par locataire. Les consommations individuelles ne sont donc pas encore disponibles ici. Seuls les montants réellement pointés ou refacturés sont affichés.</div></section></div>';
  }

  async function dbDocumentMetadata(categories) {
    if (!sb) return localRead("documents").filter(r => categories.includes(r.categorie)).map(({url, ...row}) => row);
    const fields = "id,nom_fichier,categorie,observations,local_id,locataire_id,created_at";
    const {data,error} = await sb.from("documents").select(fields).in("categorie",categories).order("created_at",{ascending:false});
    if (error) throw error;
    return data || [];
  }

  async function loadReportRecords() {
    state.reportsLoading = true;
    state.reportsError = "";
    if (state.route === "comptes-rendus") render();
    try {
      state.reportRecords = await dbDocumentMetadata([REPORT_CATEGORY,REPORT_NOTE_CATEGORY]);
      await loadContributions();
    } catch (error) {
      state.reportsError = "Impossible de charger les comptes rendus : " + (error.message || error);
    } finally {
      state.reportsLoading = false;
      if (state.route === "comptes-rendus") render();
    }
  }

  function reportDetails(row) {
    try { return JSON.parse(row.observations || "{}") || {}; }
    catch (error) { return {}; }
  }

  function annualLedgerConfig(kind) {
    if (kind === "entretien") return {category:MAINTENANCE_BUDGET_CATEGORY,title:"Budget annuel d’entretien",unit:"€ HT",yearLabel:"Année entretien",posts:Object.entries(entretienCategories).map(([key,label])=>[key,label,""])};
    const record = state.annualLedgers.energie.records.find(r=>r.categorie===ENERGY_METERS_CATEGORY);
    const meters = record ? reportDetails(record).compteurs : {};
    const posts = ENERGY_POSTS.map(([key,title,detail])=>{
      const number = String(meters?.[key] || "");
      return [key,title,/^\d{6,18}$/.test(number) ? `${detail} · Compteur n° ${number}` : detail];
    });
    return {category:ENERGY_CATEGORY,title:"Dépenses énergie",unit:"€ TTC",yearLabel:"Année énergie",posts};
  }

  async function loadAnnualRecords(kind) {
    const ledger = state.annualLedgers[kind];
    ledger.loading = true;
    ledger.error = "";
    if (state.route === kind) render();
    try {
      const categories = [annualLedgerConfig(kind).category];
      if (kind === "energie") categories.push(ENERGY_METERS_CATEGORY);
      ledger.records = await dbDocumentMetadata(categories);
      if (kind === "energie") ledger.entries = await dbDocumentMetadata([ENERGY_ENTRY_CATEGORY]);
    } catch (error) {
      ledger.error = "Impossible de charger les dépenses : " + (error.message || error);
    } finally {
      ledger.loading = false;
      if (state.route === kind) render();
    }
  }

  function annualByYear(kind, records = state.annualLedgers[kind].records) {
    const byYear = kind === "entretien" ? entretienAnnualDefaults() : new Map();
    for (const record of records) {
      const details = reportDetails(record);
      const year = Number(details.annee);
      if (Number.isInteger(year) && year >= 2000 && year <= 2100 && !byYear.get(year)?.id) {
        const savedPosts = details.postes || {};
        byYear.set(year,{id:record.id,savedPosts,posts:{...byYear.get(year)?.posts,...savedPosts}});
      }
    }
    return byYear;
  }

  function maintenanceTtc(ht, recordedTtc) {
    if (ht == null) return null;
    return Number.isFinite(recordedTtc) ? recordedTtc : Math.round(Math.round(ht*100)*6/5)/100;
  }

  function renderEnergyEntries() {
    const ledger = state.annualLedgers.energie;
    const records = ledger.entries || [];
    const years = [...new Set([Number(currentMonth().slice(0,4)), ...annualByYear("energie").keys(), ...records.map(row=>Number(reportDetails(row).annee)).filter(Number.isInteger)])].sort((a,b)=>b-a);
    let year = Number(ledger.year);
    if (!years.includes(year)) year = years[0];
    ledger.year = String(year);
    const rows = records.filter(row=>Number(reportDetails(row).annee)===year)
      .sort((a,b)=>String(reportDetails(b).date||"").localeCompare(String(reportDetails(a).date||"")));
    const total = round2(rows.reduce((sum,row)=>sum+(Number(reportDetails(row).montant_ttc)||0),0));
    const actions = row => adminHtml('<div class="actions"><button class="table-action" onclick="App.openEnergyExpense(\''+escapeHtml(row.id)+'\')">Modifier</button><button class="danger" onclick="App.deleteEnergyExpense(\''+escapeHtml(row.id)+'\')">Supprimer</button></div>');
    const yearOptions = years.map(y=>'<option value="'+y+'" '+(y===year?'selected':'')+'>'+y+'</option>').join("");
    return '<section class="panel works-panel energy-expenses"><div class="panel-head"><div><h3>Dépenses complémentaires</h3><div class="table-sub">Factures ponctuelles ou nouveaux postes · montants TTC. Ajoutées au total réel annuel si un suivi annuel existe.</div></div>'+adminHtml('<button class="primary" onclick="App.openEnergyExpense()">Ajouter une dépense</button>')+'</div>'+
      '<div class="toolbar"><label>Année<select aria-label="Année des dépenses complémentaires" onchange="App.setAnnualYear(\'energie\',this.value)">'+yearOptions+'</select></label></div>'+
      (rows.length ? '<div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Date</th><th>Poste / objet</th><th>Fournisseur</th><th class="num">Montant TTC</th>'+adminHtml('<th>Actions</th>')+'</tr></thead><tbody>'+rows.map(row=>{const d=reportDetails(row);return '<tr><td>'+escapeHtml(fmtDate(d.date)||"—")+'</td><td><strong>'+escapeHtml(d.libelle||row.nom_fichier)+'</strong>'+(d.observations?'<div class="table-sub">'+escapeHtml(d.observations)+'</div>':"")+'</td><td>'+escapeHtml(d.fournisseur||"—")+'</td><td class="num">'+euro(d.montant_ttc)+'</td>'+adminHtml('<td>'+actions(row)+'</td>')+'</tr>';}).join("")+'</tbody><tfoot><tr><th colspan="3">Total complémentaire</th><th class="num">'+euro(total)+'</th>'+adminHtml('<th></th>')+'</tr></tfoot></table></div>'+
        '<div class="list mobile-list">'+rows.map(row=>{const d=reportDetails(row);return '<div class="row"><div class="row-main"><strong>'+escapeHtml(d.libelle||row.nom_fichier)+'</strong><strong>'+euro(d.montant_ttc)+' TTC</strong></div><div class="row-sub">'+escapeHtml(fmtDate(d.date)||"Date à préciser")+' · '+escapeHtml(d.fournisseur||"Sans fournisseur")+'</div>'+(d.observations?'<div>'+escapeHtml(d.observations)+'</div>':"")+actions(row)+'</div>';}).join("")+'<div class="row"><strong>Total complémentaire</strong><strong>'+euro(total)+'</strong></div></div>' : '<div class="empty">Aucune dépense complémentaire pour '+year+'.</div>')+'</section>';
  }

  function propertyTaxDetails(row) {
    return reportDetails(row);
  }

  function propertyTaxLocalIds(tenantId, year) {
    const start = String(year) + "-01-01";
    const end = String(year) + "-12-31";
    const leases = state.data.baux.filter(b => b.locataire_id === tenantId && b.local_id &&
      (!b.date_debut || b.date_debut <= end) && (!b.date_fin || b.date_fin >= start) &&
      !["Resilie","Archive"].includes(b.statut));
    const matching = [...new Set(leases.map(b => b.local_id))];
    if (matching.length) return matching;
    return [...new Set(state.data.baux.filter(b => b.locataire_id === tenantId && b.local_id).map(b => b.local_id))];
  }

  function renderPropertyTaxes() {
    setTitle("Taxes foncières");
    if (state.propertyTaxesLoading) return '<div class="empty">Chargement des taxes foncières…</div>';
    if (state.propertyTaxesError) return '<div class="notice danger">'+escapeHtml(state.propertyTaxesError)+'</div><button class="secondary" onclick="App.go(\'taxes-foncieres\')">Réessayer</button>';
    const currentYear = new Date().getFullYear();
    const allTaxRows = [...state.propertyTaxes,...state.propertyTaxBills];
    const years = [...new Set([currentYear,...allTaxRows.map(row=>Number(propertyTaxDetails(row).annee)).filter(Number.isInteger)])].sort((a,b)=>b-a);
    let year = Number(state.propertyTaxYear);
    if (!years.includes(year)) year = years[0];
    state.propertyTaxYear = String(year);
    const bill = state.propertyTaxBills.find(row=>Number(propertyTaxDetails(row).annee)===year);
    const billData = bill ? propertyTaxDetails(bill) : {};
    const rows = state.propertyTaxes.filter(row=>Number(propertyTaxDetails(row).annee)===year)
      .sort((a,b)=>String(propertyTaxDetails(a).periode_debut||"").localeCompare(String(propertyTaxDetails(b).periode_debut||"")));
    const amount = row => Number(propertyTaxDetails(row).montant_ht ?? propertyTaxDetails(row).montant ?? 0) || 0;
    const vat = row => Number(propertyTaxDetails(row).montant_tva ?? propertyTaxDetails(row).tva ?? 0) || 0;
    const gross = row => Number(propertyTaxDetails(row).montant_ttc ?? (amount(row)+vat(row))) || 0;
    const totalHt = round2(rows.reduce((sum,row)=>sum+amount(row),0));
    const totalVat = round2(rows.reduce((sum,row)=>sum+vat(row),0));
    const totalGross = round2(rows.reduce((sum,row)=>sum+gross(row),0));
    const due = status => rows.filter(row=>propertyTaxDetails(row).statut===status).reduce((sum,row)=>sum+gross(row),0);
    const yesNo = value => value ? '<span class="chip green">Oui</span>' : '<span class="chip red">Non</span>';
    const allocationActions = row => adminHtml('<div class="actions"><button class="table-action" onclick="App.openTaxAllocation(\''+escapeHtml(row.id)+'\')">Modifier</button><button class="danger" onclick="App.deleteTaxAllocation(\''+escapeHtml(row.id)+'\')">Supprimer</button></div>');
    const yearOptions = years.map(y=>'<option value="'+y+'" '+(y===year?'selected':'')+'>'+y+'</option>').join("");
    const tenantName = row => localLabel("locataires",row.locataire_id) || "Preneur non rattaché";
    const localName = row => localLabel("locaux",row.local_id) || "Local non rattaché";
    const desktopRows = rows.map(row=>{const d=propertyTaxDetails(row);const st=d.statut||((d.acquittee||d.payee_preneur)?"Payé":d.transmise?"Facture transmise":"À facturer");return '<tr><td>'+escapeHtml(tenantName(row))+'</td><td>'+escapeHtml(localName(row))+'</td><td>'+escapeHtml(fmtDate(d.periode_debut)||"—")+' → '+escapeHtml(fmtDate(d.periode_fin)||"—")+'<div class="table-sub">'+(Number(d.jours)||0)+' jours</div></td><td>'+escapeHtml(d.base_contractuelle||"—")+'</td><td class="num">'+euro(amount(row))+'</td><td class="num">'+euro(vat(row))+'</td><td class="num"><strong>'+euro(gross(row))+'</strong></td><td>'+escapeHtml(fmtDate(d.echeance)||"—")+'</td><td>'+escapeHtml(st)+'</td><td>'+yesNo(st==="Facture transmise"||st==="Payé")+'</td><td>'+yesNo(st==="Payé")+'</td>'+adminHtml('<td>'+allocationActions(row)+'</td>')+'</tr>';}).join("");
    const mobileRows = rows.map(row=>{const d=propertyTaxDetails(row);const st=d.statut||((d.acquittee||d.payee_preneur)?"Payé":d.transmise?"Facture transmise":"À facturer");return '<div class="row"><div class="row-main"><strong>'+escapeHtml(tenantName(row))+' · '+escapeHtml(localName(row))+'</strong><strong>'+euro(gross(row))+' TTC</strong></div><div class="row-sub">'+escapeHtml(fmtDate(d.periode_debut)||"—")+' au '+escapeHtml(fmtDate(d.periode_fin)||"—")+' · '+(Number(d.jours)||0)+' jours</div><div class="chips"><span class="chip">HT '+euro(amount(row))+'</span><span class="chip">TVA '+euro(vat(row))+'</span><span class="chip">'+escapeHtml(st)+'</span></div><div class="row-sub">Échéance : '+escapeHtml(fmtDate(d.echeance)||"—")+' · Base : '+escapeHtml(d.base_contractuelle||"—")+'</div>'+allocationActions(row)+'</div>';}).join("");
    const billAction = adminHtml(bill ? '<button class="secondary" onclick="App.openPropertyTax(\''+escapeHtml(bill.id)+'\')">Modifier l’avis SCI</button>' : '<button class="primary" onclick="App.openPropertyTax()">Ajouter l’avis SCI</button>');
    const billSection = bill ? '<div class="toolbar"><strong>Avis '+year+' : '+euro(billData.montant_total)+' à la charge de la SCI</strong><span>Date : '+escapeHtml(fmtDate(billData.date_facturation)||"—")+'</span><span>Acquittée par la SCI : '+yesNo(billData.acquittee_sci)+'</span><span>Surface de référence : '+(billData.surface_reference?escapeHtml(String(billData.surface_reference))+" m²":"—")+'</span>'+billAction+'</div>' :
      '<div class="notice info">Enregistrez d’abord le montant de l’avis payé par la SCI. Vous pourrez ensuite ventiler uniquement les montants récupérables prévus aux baux.</div>'+adminHtml(billAction);
    const metrics = '<div class="toolbar"><strong>Total récupérable prévisionnel : '+euro(totalGross)+' TTC</strong><span>HT '+euro(totalHt)+' · TVA '+euro(totalVat)+'</span><span>À facturer : '+euro(due("À facturer"))+'</span><span>Transmis : '+euro(due("Facture transmise")+due("Payé"))+'</span><span>Payé par preneurs : '+euro(due("Payé"))+'</span><span>À programmer / vérifier : '+euro(due("À programmer")+due("En attente du choix")+due("À vérifier"))+'</span></div>';
    const allocationTable = rows.length ? '<div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Preneur</th><th>Local</th><th>Période / jours</th><th>Base contractuelle</th><th class="num">HT</th><th class="num">TVA</th><th class="num">TTC</th><th>Échéance</th><th>Suivi</th><th>Transmise</th><th>Acquittée</th>'+adminHtml('<th>Actions</th>')+'</tr></thead><tbody>'+desktopRows+'</tbody><tfoot><tr><th colspan="4">Total prévisionnel</th><th class="num">'+euro(totalHt)+'</th><th class="num">'+euro(totalVat)+'</th><th class="num">'+euro(totalGross)+'</th><th colspan="4"></th>'+adminHtml('<th></th>')+'</tr></tfoot></table></div><div class="list mobile-list">'+mobileRows+'<div class="row"><strong>Total récupérable TTC</strong><strong>'+euro(totalGross)+'</strong></div></div>' : '<div class="empty">Aucune refacturation enregistrée pour '+year+'.</div>';
    return '<section class="panel works-panel property-tax-panel"><div class="panel-head"><div><h3>Taxe foncière payée par la SCI</h3><div class="table-sub">Avis annuel et montant total réellement supporté par la SCI</div></div></div>'+
      '<div class="toolbar"><label>Année<select aria-label="Année taxe foncière" onchange="App.setPropertyTaxYear(this.value)">'+yearOptions+'</select></label></div>'+billSection+
      '<div class="panel-head"><div><h3>Répartition / refacturation aux preneurs</h3><div class="table-sub">Montants calculés ou saisis selon la base prévue au bail</div></div>'+adminHtml(bill?'<button class="primary" onclick="App.openTaxAllocation()">Ajouter une refacturation</button>':'')+'</div>'+
      metrics+allocationTable+'</section>';
  }

  async function loadPropertyTaxes() {
    state.propertyTaxesLoading = true;
    state.propertyTaxesError = "";
    render();
    try {
      const [allocations,bills] = await Promise.all([
        dbDocumentMetadata([PROPERTY_TAX_CATEGORY]),
        dbDocumentMetadata([PROPERTY_TAX_BILL_CATEGORY])
      ]);
      state.propertyTaxes = allocations;
      state.propertyTaxBills = bills;
    }
    catch(error) { state.propertyTaxesError = "Impossible de charger les taxes foncières : "+(error.message||error); }
    finally { state.propertyTaxesLoading = false; if(state.route==="taxes-foncieres") render(); }
  }

  function renderAnnualLedger(kind) {
    const ledger = state.annualLedgers[kind];
    const config = annualLedgerConfig(kind);
    if (ledger.loading) return '<div class="empty">Chargement des dépenses…</div>';
    if (ledger.error) return `<div class="notice danger">${escapeHtml(ledger.error)}</div><button class="secondary" onclick="App.go('${kind}')">Réessayer</button>`;
    const records = annualByYear(kind);
    const entryYears = kind === "energie" ? (ledger.entries || []).map(row=>Number(reportDetails(row).annee)).filter(Number.isInteger) : [];
    const years = [...new Set([...records.keys(),...entryYears])].sort((a,b)=>b-a);
    const requestedYear = Number(ledger.year);
    const year = years.includes(requestedYear) ? requestedYear : (years[0] || Number(currentMonth().slice(0,4)));
    const current = records.get(year);
    const previous = records.get(year-1);
    const format = new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"});
    const dual = kind === "entretien";
    const display = (amount,suffix="") => amount == null ? "—" : format.format(amount)+suffix;
    const amount = (record,key,kind) => {
      const value = record?.posts[key]?.[kind];
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    };
    const periods = [[previous,"reel"],[current,"prevision"],[current,"reel"]];
    const rows = config.posts.map(([key,title,detail])=>{
      const values = periods.map(([record,field])=>amount(record,key,field));
      const ttc = periods.map(([record,field],index)=>maintenanceTtc(values[index],amount(record,key,field+"_ttc")));
      return {key,title,detail,values,ttc};
    });
    const totalFor = field => [0,1,2].map(index => rows.some(r=>r[field][index] !== null) ? round2(rows.reduce((s,r)=>s+(r[field][index] ?? 0),0)) : null);
    const totals = {values:totalFor("values"),ttc:totalFor("ttc")};
    if (kind === "energie") {
      const extraTotal = round2((ledger.entries || []).filter(row=>Number(reportDetails(row).annee)===year)
        .reduce((sum,row)=>sum+(Number(reportDetails(row).montant_ttc)||0),0));
      if (extraTotal || totals.values[2] !== null) totals.values[2] = round2((totals.values[2] || 0) + extraTotal);
    }
    const headings = [`Réel ${year-1}`,`Prévision ${year}`,`Réel ${year}`];
    const columns = headings.flatMap(h=>dual ? [h+" HT",h+" TTC"] : [h+" TTC"]);
    const valueCells = ({values,ttc},tag="td") => values.flatMap((v,i)=>dual ? [v,ttc[i]] : [v]).map(v=>`<${tag} class="num">${display(v)}</${tag}>`).join("");
    const mobileValues = ({values,ttc}) => `<div class="works-amounts">${values.map((value,index)=>`<span>${headings[index]}${dual?"":" TTC"}<b>${display(value,dual?" HT":"")}</b>${dual && value!==null?`<b>${display(ttc[index]," TTC")}</b>`:""}</span>`).join("")}</div>`;
    const postAction = row => {
      const label = row.values[2] === null ? "Saisir le réel" : "Modifier";
      return `<button class="table-action" aria-label="${label} : ${row.title}" onclick="App.openAnnualForm('${kind}',${year},'${row.key}')">${label}</button>`;
    };
    return `<section class="${kind==="energie"?"desktop-wrap":""} panel works-panel annual-ledger ${kind==="entretien"?"entretien-budget":""}">
      <div class="panel-head"><div><h3>${config.title}</h3><div class="table-sub">${dual?"HT et TTC · TVA 20 %":"Montants TTC"}</div></div>${adminHtml(`<button class="primary" onclick="App.openAnnualForm('${kind}')">Ajouter une année</button>`)}</div>
      ${current ? `
      <div class="toolbar"><select aria-label="${config.yearLabel}" onchange="App.setAnnualYear('${kind}',this.value)">${years.map(y=>`<option value="${y}" ${y===year?"selected":""}>${y}</option>`).join("")}</select>
      ${adminHtml(`<button class="secondary" onclick="App.openAnnualForm('${kind}',${year})">Modifier ${year}</button>`)}</div>
      <div class="table-wrap desktop-table"><table class="data-table energy-table"><thead><tr><th>Poste</th>${columns.map(h=>`<th class="num">${h}</th>`).join("")}${adminHtml("<th>Action</th>")}</tr></thead>
      <tbody>${rows.map(r=>`<tr><td><strong>${r.title}</strong>${r.detail ? `<div class="table-sub">${r.detail}</div>` : ""}</td>${valueCells(r)}${adminHtml(`<td>${postAction(r)}</td>`)}</tr>`).join("")}</tbody>
      <tfoot><tr><th>Total</th>${valueCells(totals,"th")}${adminHtml("<td></td>")}</tr></tfoot></table></div>
      <div class="list mobile-list"><div class="row"><strong>Total</strong>${mobileValues(totals)}</div>${rows.map(r=>`<div class="row"><div><strong>${r.title}</strong>${r.detail ? `<div class="table-sub">${r.detail}</div>` : ""}</div>${mobileValues(r)}${adminHtml(`<div class="actions">${postAction(r)}</div>`)}</div>`).join("")}</div>
      ` : '<div class="empty">Aucune dépense enregistrée</div>'}
    </section>`;
  }

  function findReport(id) {
    return state.reportRecords.find(r => r.id === id && r.categorie === REPORT_CATEGORY);
  }

  async function loadContributions() {
    state.contributionsError = "";
    try { state.contributions = await dbList("contributions"); }
    catch (error) { state.contributionsError = "Les notes et annotations récentes sont indisponibles."; }
  }

  function contributionAuthor(email) {
    if (email === CONTRIBUTOR_EMAIL) return "Matthieu Lonchamp";
    if (email === cfg.adminEmail || email === "local") return "Michel Bidal";
    return email;
  }

  function contributionHtml(row, actions = "") {
    return `<article class="report-note">${row.title ? `<strong>${escapeHtml(row.title)}</strong>` : ""}<div class="table-sub">${escapeHtml(row.author)} · ${escapeHtml(fmtDate(row.created_at))}</div><p>${escapeHtml(row.body)}</p>${actions}</article>`;
  }

  function reportAnnotations(id) {
    const legacy = state.reportRecords.filter(n=>n.categorie===REPORT_NOTE_CATEGORY && reportDetails(n).report_id===id)
      .map(n=>({...n,author:reportDetails(n).author,body:reportDetails(n).text}));
    const recent = state.contributions.filter(n=>n.report_id===id).map(n=>({...n,author:contributionAuthor(n.author_email)}));
    return [...legacy,...recent].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  }

  function renderNotes() {
    setTitle("Notes");
    const notes = state.contributions.filter(n=>!n.report_id).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
    const body = state.contributionsLoading ? '<div class="empty">Chargement des notes…</div>'
      : state.contributionsError ? `<div class="notice danger">${escapeHtml(state.contributionsError)}</div>`
      : notes.length ? notes.map(n=>{
        const actions = canManageContribution(n)
          ? `<div class="actions"><button class="table-action" onclick="App.openContribution('', '${escapeHtml(n.id)}')">Modifier</button><button class="danger" onclick="App.deleteContribution('${escapeHtml(n.id)}')">Supprimer</button></div>`
          : "";
        return contributionHtml({...n,author:contributionAuthor(n.author_email)},actions);
      }).join("") : '<div class="empty">Aucune note déposée</div>';
    return `<section class="desktop-wrap panel reports-panel"><div class="panel-head"><h3>Notes partagées</h3>${canContribute() && !state.contributionsLoading && !state.contributionsError?'<button class="primary" onclick="App.openContribution()">Déposer une note</button>':""}</div><div class="list">${body}</div></section>`;
  }

  function renderReports() {
    setTitle("Comptes rendus");
    const rows = state.reportRecords.filter(r => r.categorie === REPORT_CATEGORY)
      .sort((a,b) => String(reportDetails(b).date || "").localeCompare(String(reportDetails(a).date || "")));
    const report = findReport(state.reportId);
    if (state.reportsLoading) return '<div class="empty">Chargement des comptes rendus…</div>';
    if (state.reportsError) return `<div class="notice danger">${escapeHtml(state.reportsError)}</div><button class="secondary" onclick="App.go('comptes-rendus')">Réessayer</button>`;
    if (!report) return `<section class="desktop-wrap panel reports-panel">
      <div class="panel-head"><h3>Comptes rendus</h3>${adminHtml('<button class="primary" onclick="App.openReportForm()">Ajouter un compte rendu</button>')}</div>
      <div class="list">${rows.length ? rows.map(r => {
        const d = reportDetails(r);
        const count = reportAnnotations(r.id).length;
        return `<button class="report-row" onclick="App.viewReport('${escapeHtml(r.id)}')"><span><strong>${escapeHtml(d.title || r.nom_fichier)}</strong><small>${escapeHtml(fmtDate(d.date))} · PDF</small></span><span class="report-count">${count} annotation${count===1?"":"s"} <b aria-hidden="true">›</b></span></button>`;
      }).join("") : '<div class="empty">Aucun compte rendu</div>'}</div>
    </section>`;
    const d = reportDetails(report);
    const id = escapeHtml(report.id);
    const notes = reportAnnotations(report.id);
    return `<div class="desktop-wrap">
      <button class="table-action" onclick="App.viewReport('')">← Comptes rendus</button>
      <section class="panel reports-panel">
        <div class="panel-head"><div><h3>${escapeHtml(d.title || report.nom_fichier)}</h3><div class="table-sub">${escapeHtml(fmtDate(d.date))} · PDF</div></div><button class="secondary" onclick="App.downloadReport('${id}',this)">Télécharger le PDF</button></div>
      </section>
      <section class="panel reports-panel">
        <div class="panel-head"><h3>Annotations</h3>${canContribute() && !state.contributionsError?`<button class="primary" onclick="App.openContribution('${id}')">Ajouter une annotation</button>`:""}</div>
        <div class="list">${state.contributionsError?`<div class="notice danger">${escapeHtml(state.contributionsError)}</div>`:""}${notes.length ? notes.map(contributionHtml).join("") : '<div class="empty">Aucune annotation</div>'}</div>
      </section>
    </div>`;
  }

  async function readReportPdf(file) {
    if (!file || file.size > REPORT_MAX_BYTES || await file.slice(0,5).text() !== "%PDF-") {
      throw new Error("Choisissez un fichier PDF de 3 Mo maximum.");
    }
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Impossible de lire le PDF."));
      reader.readAsDataURL(new Blob([file], {type:"application/pdf"}));
    });
  }

  function leaseDocumentId(bail) {
    return /^document:([a-f0-9-]{36})$/i.exec(String(bail.document_url || ""))?.[1] || "";
  }

  async function downloadStoredPdf({id, category, bailId, maxBytes}, button) {
    if (!id || !state.profile?.actif || button.disabled) return;
    button.disabled = true;
    try {
      let doc;
      if (sb) {
        let query = sb.from("documents").select("url,nom_fichier").eq("id",id).eq("categorie",category);
        if (bailId) query = query.eq("bail_id",bailId);
        const {data,error} = await query.single();
        if (error) throw error;
        doc = data;
      } else {
        doc = localRead("documents").find(r => r.id === id && r.categorie === category && (!bailId || r.bail_id === bailId));
      }
      const value = doc?.url;
      if (!value?.startsWith(PDF_DATA_PREFIX) || value.length > 4 * Math.ceil(maxBytes / 3) + PDF_DATA_PREFIX.length) throw new Error("PDF indisponible.");
      const binary = atob(value.slice(PDF_DATA_PREFIX.length));
      if (!binary.startsWith("%PDF-") || binary.length > maxBytes) throw new Error("PDF invalide.");
      const href = URL.createObjectURL(new Blob([Uint8Array.from(binary,c => c.charCodeAt(0))], {type:"application/pdf"}));
      const link = document.createElement("a");
      link.href = href;
      link.download = doc.nom_fichier;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
    } catch (error) { toast(error.message || "Téléchargement impossible."); }
    finally { button.disabled = false; }
  }

  function renderEdlVisitRow(visit, deleted = false) {
    return `<article class="row edl-visit-row"><div class="row-main"><div><div class="row-title">${escapeHtml(visit.reference)}</div><div class="row-sub">${escapeHtml(visit.snapshot?.local?.code_local || "Local à préciser")} · ${escapeHtml(visit.snapshot?.tenant?.nom_complet || "Preneur à préciser")} · ${fmtDate(visit.date)}</div>${visit.supersedes_reference ? `<div class="row-sub">Correction de ${escapeHtml(visit.supersedes_reference)}</div>` : ""}</div><span class="chip ${visit.locked ? "green" : "orange"}">${escapeHtml(visit.status)}</span></div><div class="chips"><span class="chip">${escapeHtml(visit.type)}</span><span class="chip ${visit.sync_status === "Synchronisé" ? "green" : visit.sync_status === "Conflit" ? "red" : "orange"}">${escapeHtml(visit.sync_status)}</span><span class="chip">${Number(visit.photo_count) || 0} photo(s)</span></div><div class="actions">${deleted ? `<button class="secondary" onclick="App.restoreEdl('${visit.id}')">Restaurer</button>` : `<button class="secondary" onclick="App.editEdl('${visit.id}')">${visit.locked ? "Créer une correction" : "Modifier"}</button><button class="secondary" onclick="App.printEdl('${visit.id}')">Aperçu / PDF</button><button class="danger" onclick="App.deleteEdl('${visit.id}')">Supprimer</button>`}</div></article>`;
  }

  function renderEdlList() {
    setTitle("États des lieux");
    const activeVisits = state.edlVisits.filter((row) => !row.deleted_at);
    const deletedVisits = state.edlVisits.filter((row) => !!row.deleted_at);
    const pending = state.edlVisits.filter((row) => row.sync_status !== "Synchronisé").length;
    return `<div class="desktop-wrap edl-wrap">
      <section class="panel edl-status-panel">
        <div class="panel-head"><h3>Mode terrain · cet appareil</h3><span class="chip ${navigator.onLine ? "green" : "orange"}">${navigator.onLine ? "En ligne" : "Hors connexion"}</span></div>
        <div class="edl-status-grid"><div><strong>${activeVisits.length}</strong><span>Dossiers actifs</span></div><div><strong>${pending}</strong><span>À synchroniser</span></div><button class="primary" onclick="App.syncEdl()" ${navigator.onLine ? "" : "disabled"}>Synchroniser maintenant</button></div>
        <div class="notice warning">Les modifications restent possibles. Un document signé est corrigé par une nouvelle version ; l’original signé est conservé. « Supprimer » masque le dossier sans effacer ses données et permet de le restaurer.</div>
        <div class="notice warning">Les brouillons, photos et signatures sont conservés dans le stockage de ce navigateur. Ce stockage local n’est pas chiffré par l’application : protégez l’accès à l’appareil et ne partagez pas votre session.</div>
      </section>
      <section class="panel"><div class="panel-head"><h3>Dossiers de visite</h3><button class="primary" onclick="App.openEdlForm()">Préparer une visite</button></div>
        ${state.edlLoading ? `<div class="empty">Chargement des dossiers enregistrés sur cet appareil…</div>` : activeVisits.length ? `<div class="list">${activeVisits.map((visit) => renderEdlVisitRow(visit)).join("")}</div>` : `<div class="empty">Aucune visite préparée sur cet appareil.</div>`}</section>
      ${deletedVisits.length ? `<section class="panel"><div class="panel-head"><h3>États des lieux supprimés · restaurables</h3></div><div class="list">${deletedVisits.map((visit) => renderEdlVisitRow(visit, true)).join("")}</div></section>` : ""}
      </div>`;
  }

  function edlConditionButton(roomId, item, condition, label) {
    const selected = item.condition === condition ? "selected" : "";
    return `<button type="button" class="edl-score ${condition.toLowerCase()} ${selected}" aria-pressed="${item.condition === condition}" onclick="App.setEdlCondition('${roomId}','${item.id}','${condition}')" title="${label}">${condition}<span>${label}</span></button>`;
  }

  function renderEdlDetail() {
    setTitle("État des lieux");
    const visit = state.edlCurrent;
    if (!visit) return renderEdlList();
    const localName = visit.snapshot?.local?.code_local || "Local à préciser";
    const tenantName = visit.snapshot?.tenant?.nom_complet || "Preneur à préciser";
    const score = (roomId, item) => [edlConditionButton(roomId, item, "N", "Neuf"), edlConditionButton(roomId, item, "B", "Bon"), edlConditionButton(roomId, item, "U", "Usage"), edlConditionButton(roomId, item, "D", "Dégradé")].join("");
    return `<div class="desktop-wrap edl-wrap">
      <div class="edl-topline"><button class="secondary" onclick="App.backToEdlList()">← Dossiers</button><span class="chip ${visit.sync_status === "Synchronisé" ? "green" : "orange"}">${escapeHtml(visit.sync_status)}</span><span class="chip">${escapeHtml(visit.status)}</span>${visit.locked ? `<button class="secondary" onclick="App.editEdl('${visit.id}')">Créer une correction</button>` : ""}<button class="danger" onclick="App.deleteEdl('${visit.id}')">Supprimer</button></div>${visit.supersedes_reference ? `<div class="notice info">Version corrective de ${escapeHtml(visit.supersedes_reference)}. L’original signé est conservé.</div>` : ""}
      <section class="panel"><div class="panel-head"><h3>${escapeHtml(visit.reference)}</h3><span>${escapeHtml(visit.type)} · ${fmtDate(visit.date)}</span></div><div class="edl-summary"><div><b>Local</b><span>${escapeHtml(localName)}</span></div><div><b>Preneur</b><span>${escapeHtml(tenantName)}</span></div><div><b>Bail</b><span>${escapeHtml(visit.snapshot?.bail?.id ? fmtDate(visit.snapshot.bail.date_debut) + " - " + fmtDate(visit.snapshot.bail.date_fin) : "Non rattaché")}</span></div><div><b>État</b><span>${escapeHtml(visit.status)} · ${escapeHtml(visit.signature_status)}</span></div></div></section>
      <section class="panel"><div class="panel-head"><h3>Informations de la visite</h3></div><div class="form-grid edl-metadata"><label>Date<input type="date" value="${escapeHtml(visit.date)}" onchange="App.updateEdlMetadata('date',this.value)" ${visit.locked ? "disabled" : ""}></label><label>Nom du preneur<input value="${escapeHtml(visit.snapshot?.tenant?.nom || "")}" onchange="App.updateEdlMetadata('nom',this.value)" ${visit.locked ? "disabled" : ""}></label><label>Prénom du preneur<input value="${escapeHtml(visit.snapshot?.tenant?.prenom || "")}" onchange="App.updateEdlMetadata('prenom',this.value)" ${visit.locked ? "disabled" : ""}></label></div></section>
      <section class="panel edl-actions-panel"><div class="edl-action-grid"><button class="primary" onclick="App.openEdlCamera('${visit.id}')" ${visit.locked ? "disabled" : ""}>📷 Photographier</button><label class="secondary edl-file-button">Importer des photos<input type="file" accept="image/*" multiple onchange="App.importEdlPhotos('${visit.id}',this)"></label><button class="secondary" onclick="App.addEdlRoom()" ${visit.locked ? "disabled" : ""}>Ajouter une pièce</button><button class="secondary" onclick="App.addEdlMeter()" ${visit.locked ? "disabled" : ""}>Ajouter un compteur</button><button class="secondary" onclick="App.printEdl('${visit.id}')">Aperçu / PDF</button><button class="secondary" onclick="App.exportEdlBundle('${visit.id}')">Export de secours</button></div></section>
      ${visit.rooms.map((room) => `<section class="panel edl-room"><div class="panel-head"><h3>${escapeHtml(room.name)}</h3><button class="secondary" onclick="App.setEdlRoomChecked('${room.id}',${!room.checked})" ${visit.locked ? "disabled" : ""}>${room.checked ? "Pièce vérifiée" : "Valider cette pièce"}</button></div><label>Nom de la pièce<input value="${escapeHtml(room.name)}" onchange="App.updateEdlRoom('${room.id}','name',this.value)" ${visit.locked ? "disabled" : ""}></label>${room.items.map((item) => `<article class="edl-item"><div class="edl-item-heading"><strong>${escapeHtml(item.name)}</strong><span>${item.condition ? escapeHtml(item.condition) : "Non renseigné"}</span></div><div class="edl-score-row">${score(room.id, item)}<select aria-label="État complémentaire" onchange="App.setEdlCondition('${room.id}','${item.id}',this.value)" ${visit.locked ? "disabled" : ""}><option value="" ${!item.condition ? "selected" : ""}>Non renseigné</option><option value="SO" ${item.condition === "SO" ? "selected" : ""}>SO · Sans objet</option><option value="NV" ${item.condition === "NV" ? "selected" : ""}>NV · Non vérifié</option></select></div><label>Fonctionnement<select onchange="App.updateEdlItem('${room.id}','${item.id}','functioning',this.value)" ${visit.locked ? "disabled" : ""}>${["Fonctionnel", "Dysfonctionnement", "Non vérifié", "Sans objet"].map((value) => `<option ${item.functioning === value ? "selected" : ""}>${value}</option>`).join("")}</select></label><textarea placeholder="Observation / réserve" onchange="App.updateEdlItem('${room.id}','${item.id}','observation',this.value)" ${visit.locked ? "disabled" : ""}>${escapeHtml(item.observation)}</textarea><div class="edl-item-foot"><span>${state.edlPhotos.filter((photo) => photo.visit_id === visit.id && photo.element === item.name).length} photo(s)</span>${item.condition === "D" ? `<button class="secondary" onclick="App.openEdlCamera('${visit.id}','${escapeHtml(item.name)}')" ${visit.locked ? "disabled" : ""}>Photographier le défaut</button><button class="secondary" onclick="App.createEdlIntervention('${room.id}','${item.id}')">Créer une intervention</button>` : ""}</div></article>`).join("")}</section>`).join("")}
      <section class="panel"><div class="panel-head"><h3>Clés remises et restituées</h3></div><div class="edl-key-list">${visit.keys.map((key, index) => `<div class="edl-key-row"><strong>${escapeHtml(key.name)}</strong><label>Remises<input type="number" min="0" step="1" value="${Number(key.given) || 0}" onchange="App.updateEdlKey(${index},'given',this.value)" ${visit.locked ? "disabled" : ""}></label><label>Restituées<input type="number" min="0" step="1" value="${Number(key.returned) || 0}" onchange="App.updateEdlKey(${index},'returned',this.value)" ${visit.locked ? "disabled" : ""}></label><span>Manquantes : ${Math.max(0, Number(key.given || 0) - Number(key.returned || 0))}</span></div>`).join("")}</div></section>
      <section class="panel"><div class="panel-head"><h3>Relevés de compteurs</h3></div>${visit.meters.length ? `<div class="edl-meter-list">${visit.meters.map((meter, index) => `<div class="edl-meter-row"><strong>${escapeHtml(meter.type || "Compteur")}</strong><span>${escapeHtml(meter.reference || "Référence non renseignée")}</span><label>Index (${escapeHtml(meter.unit || "unité")})<input type="number" min="0" step="any" value="${escapeHtml(meter.index ?? "")}" onchange="App.updateEdlMeter(${index},'index',this.value)" ${visit.locked ? "disabled" : ""}></label><label><input type="checkbox" ${meter.shared ? "checked" : ""} onchange="App.updateEdlMeter(${index},'shared',this.checked)" ${visit.locked ? "disabled" : ""}> Compteur partagé</label><textarea placeholder="Observation" onchange="App.updateEdlMeter(${index},'observation',this.value)" ${visit.locked ? "disabled" : ""}>${escapeHtml(meter.observation || "")}</textarea></div>`).join("")}</div>` : `<div class="empty">Aucun compteur renseigné.</div>`}</section>
      <section class="panel"><div class="panel-head"><h3>Observations et réserves</h3></div><label>Observations du constat<textarea onchange="App.updateEdlField('general_observations',this.value)" ${visit.locked ? "disabled" : ""}>${escapeHtml(visit.general_observations || "")}</textarea></label><label>Réserves<textarea onchange="App.updateEdlField('reservations',this.value)" ${visit.locked ? "disabled" : ""}>${escapeHtml(visit.reservations || "")}</textarea></label><label>Travaux convenus (sans attribution automatique de responsabilité)<textarea onchange="App.updateEdlField('agreements',this.value)" ${visit.locked ? "disabled" : ""}>${escapeHtml(visit.agreements || "")}</textarea></label></section>
      <section class="panel"><div class="panel-head"><h3>Photographies (${state.edlPhotos.length})</h3></div>${state.edlPhotos.length ? `<div class="edl-gallery">${state.edlPhotos.map((photo) => `<figure><img src="${photo.previewUrl}" alt="${escapeHtml(photo.element)}" loading="lazy"><figcaption>${escapeHtml(photo.element)} · ${fmtDate(photo.captured_at)} ${escapeHtml(photo.caption || "")}</figcaption>${!visit.locked && !photo.storage_key ? `<button class="danger" onclick="App.deleteEdlPhoto('${photo.id}')">Retirer</button>` : ""}</figure>`).join("")}</div>` : `<div class="empty">Les photos prises ici sont enregistrées dans IndexedDB sur cet appareil.</div>`}</section>
      <section class="panel edl-signatures"><div class="panel-head"><h3>Signatures manuscrites</h3><span class="notice warning">Signature dessinée non qualifiée ; le document doit être lu avant validation.</span></div><div class="edl-signature-grid">${["bailleur", "preneur"].map((role) => { const signature = visit.signatures.find((row) => row.role === role); const outcome = visit.signature_outcomes?.[role] || ""; return `<div class="edl-signature-card"><label>${role === "bailleur" ? "Nom du représentant bailleur" : "Nom du preneur signataire"}<input id="edl-signer-${role}" value="${escapeHtml(signature?.name || (role === "bailleur" ? state.profile?.nom || "" : visit.snapshot?.tenant?.nom_complet || ""))}" ${visit.locked ? "disabled" : ""}></label><label>Qualité<input id="edl-quality-${role}" value="${escapeHtml(signature?.quality || (role === "bailleur" ? "Représentant de la SCI RUVELON" : "Preneur"))}" ${visit.locked ? "disabled" : ""}></label>${signature ? `<img class="edl-saved-signature" src="${escapeHtml(signature.image_data_url)}" alt="Signature ${role} de ${escapeHtml(signature.name)}"><small>${escapeHtml(signature.name)} · ${fmtDate(signature.signed_at_device)}</small>` : outcome ? `<div class="notice warning">${outcome === "refus" ? "Signature refusée" : outcome === "absent" ? "Signataire absent" : "Signature différée"}</div>` : `<canvas class="edl-signature-canvas" data-edl-signature="${role}" aria-label="Signature ${role}"></canvas>`}<label class="edl-outcome">Situation<select onchange="App.setEdlSignatureOutcome('${role}',this.value)" ${signature || visit.locked ? "disabled" : ""}><option value="" ${!outcome ? "selected" : ""}>À recueillir</option><option value="refus" ${outcome === "refus" ? "selected" : ""}>Refus</option><option value="absent" ${outcome === "absent" ? "selected" : ""}>Absent</option><option value="differee" ${outcome === "differee" ? "selected" : ""}>Différée</option></select></label>${!signature && !outcome && !visit.locked ? `<label class="edl-sign-consent"><input type="checkbox" id="edl-sign-consent-${role}"> Le signataire confirme avoir lu le document.</label><button class="secondary" onclick="App.saveEdlSignature('${role}')">Enregistrer la signature</button>` : ""}${signature && !visit.locked ? `<button class="secondary" onclick="App.clearEdlSignature('${role}')">Refaire</button>` : ""}</div>`; }).join("")}</div>${visit.locked ? `<div class="notice info">Document figé · empreinte SHA-256 : ${escapeHtml(visit.document_hash || "non calculée")}</div>` : `<label class="edl-consent"><input type="checkbox" id="edl-consent"> Je confirme avoir consulté le contenu et les annexes avant de figer le document.</label><div class="actions"><button class="primary" onclick="App.finalizeAndSyncEdl()">Valider les signatures et synchroniser</button><button class="secondary" onclick="App.saveEdlNow()">Enregistrer le brouillon</button></div>`}</section>
      </div>`;
  }

  function renderPlus() {
    setTitle("Plus");
    const installUrl = `${location.origin}${location.pathname}`;
    const qrUrl = "./install-qr.png";
    return `
      <div class="desktop-wrap grid">
        <div class="panel install-panel">
          <div class="panel-head"><h3>Installer sur téléphone</h3></div>
          <div class="install-content">
            <div class="install-qr-wrap">
              <img class="install-qr" src="${escapeHtml(qrUrl)}" alt="QR code pour ouvrir SCI RUVELON GESTION sur téléphone" width="240" height="240">
            </div>
            <div class="install-copy">
              <strong>Scannez ce QR code avec l'appareil photo du téléphone</strong>
              <p>Ouvrez ensuite le lien et ajoutez l'application à l'écran d'accueil.</p>
              <div class="install-steps">
                <div><b>Android</b><span>Chrome → menu ⋮ → Installer l'application</span></div>
                <div><b>iPhone</b><span>Safari → Partager → Sur l'écran d'accueil</span></div>
              </div>
              <a class="install-link" href="${escapeHtml(installUrl)}" target="_blank" rel="noopener">${escapeHtml(installUrl)}</a>
              <div class="actions">
                <button class="primary" onclick="App.installApp()">Installer</button>
                <button class="secondary" onclick="App.copyInstallLink()">Copier le lien</button>
              </div>
            </div>
          </div>
        </div>
        ${state.isAdmin && state.user?.id && sb && !state.localMode ? `<div class="panel"><div class="panel-head"><h3>Mode terrain et états des lieux</h3><span class="chip ${state.edlEnabled ? "green" : "orange"}">${state.edlEnabled ? "Activé sur cet appareil" : "Désactivé"}</span></div><p class="panel-copy">Les visites et photos hors connexion restent dans ce navigateur et sont isolées par votre identifiant de connexion.</p><div class="actions"><button class="${state.edlEnabled ? "danger" : "primary"}" onclick="App.toggleEdlTerrain()">${state.edlEnabled ? "Désactiver sur cet appareil" : "Activer le mode terrain"}</button>${state.edlEnabled ? `<button class="secondary" onclick="App.go('etats-lieux')">Ouvrir les états des lieux</button>` : ""}</div></div>` : ""}
        <div class="panel">
          <div class="panel-head"><h3>Compte</h3></div>
          <div class="notice info">${escapeHtml(state.user ? state.user.email : "")}</div>
          <div class="actions stack">
            <button class="primary" onclick="App.openPasswordChange()">Changer le mot de passe</button>
            <button class="secondary" onclick="App.signOut()">Se deconnecter</button>
          </div>
        </div>
      </div>`;
  }

  function renderUsers() {
    setTitle("Utilisateurs");
    if (!canManageUsers()) return '<div class="notice danger">Accès réservé à Michel Bidal.</div>';
    const body = state.usersLoading
      ? '<div class="empty">Chargement des utilisateurs…</div>'
      : state.usersError
        ? `<div class="notice danger">${escapeHtml(state.usersError)}</div><button class="secondary" onclick="App.loadUsers()">Réessayer</button>`
        : state.users.length
          ? `<div class="user-admin-list">${state.users.map((user) => {
              const email = escapeHtml(user.email);
              const emailArg = encodeURIComponent(user.email);
              const isSelf = email.toLowerCase() === String(state.profile?.email || "").toLowerCase();
              return `<article class="user-admin-row">
                <div class="user-admin-main"><strong>${escapeHtml(user.nom)}</strong><span>${email}</span></div>
                <div class="user-admin-meta"><span class="chip">${user.role === "admin" ? "Administrateur" : user.role === "tenant" ? "Locataire" : "Lecture seule"}</span>${user.role === "tenant" ? `<span class="chip">${escapeHtml(localLabel("locataires",user.locataire_id) || "Dossier non associé")}</span>` : ""}<span class="chip ${user.actif ? "green" : "orange"}">${user.actif ? "Actif" : "Désactivé"}</span></div>
                <div class="user-admin-actions"><button class="table-action" onclick="App.openUserForm('${emailArg}')">Gérer</button><button class="secondary" onclick="App.openUserPassword('${emailArg}')">Définir mot de passe</button><button class="secondary" onclick="App.sendUserPasswordLink('${emailArg}')">Envoyer un lien</button></div>
                ${isSelf ? '<small class="user-admin-self">Compte administrateur connecté</small>' : ""}
              </article>`;
            }).join("")}</div>`
          : '<div class="empty">Aucun utilisateur autorisé.</div>';
    const portalAction = tenantPortalSchemaReady()
      ? '<button class="primary" onclick="App.openNewTenantAccess()">Ajouter un accès locataire</button>'
      : '<span class="chip orange">Portail locataire à initialiser</span>';
    return `<div class="desktop-wrap"><section class="panel user-admin-panel"><div class="panel-head"><h3>Comptes autorisés</h3><div class="actions">${portalAction}<button class="table-action" onclick="App.loadUsers()">Actualiser</button></div></div><div class="notice info">Les mots de passe ne sont pas conservés ni consultables après leur définition. L’accès locataire est limité à un seul dossier preneur.</div>${body}</section></div>`;
  }

  async function loadUsers() {
    if (!canManageUsers()) return toast("Gestion des utilisateurs réservée à Michel Bidal.");
    if (!sb || state.localMode) {
      state.usersError = "La gestion des utilisateurs est disponible uniquement sur la base en ligne.";
      state.usersLoading = false;
      if (state.route === "utilisateurs") render();
      return;
    }
    state.usersLoading = true;
    state.usersError = "";
    if (state.route === "utilisateurs") render();
    try {
      const { data, error } = await sb.from("app_users").select("*").order("nom", { ascending: true });
      if (error) throw error;
      state.users = data || [];
    } catch (error) {
      state.usersError = error.message || "Impossible de charger les utilisateurs.";
    } finally {
      state.usersLoading = false;
      if (state.route === "utilisateurs") render();
    }
  }

  function openUserForm(email) {
    if (!canManageUsers()) return toast("Gestion des utilisateurs réservée à Michel Bidal.");
    email = decodeURIComponent(email);
    const user = state.users.find((item) => item.email.toLowerCase() === String(email).toLowerCase());
    if (!user) return toast("Utilisateur introuvable.");
    const isSelf = user.email.toLowerCase() === String(state.profile?.email || "").toLowerCase();
    const fields = [
      { name: "email", label: "Identifiant e-mail", value: user.email, readonly: true },
      { name: "nom", label: "Nom affiché", value: user.nom, required: true }
    ];
    if (isSelf) {
      fields.push({ type: "hidden", name: "role", value: user.role }, { type: "hidden", name: "actif", value: "true" });
    } else {
      fields.push(
        { type: "select", name: "role", label: "Droits", value: user.role, options: [{ value: "lecture", label: "Lecture seule" }, ...(tenantPortalSchemaReady() ? [{ value: "tenant", label: "Locataire" }] : []), { value: "admin", label: "Administrateur" }] },
        ...(tenantPortalSchemaReady() ? [{ type: "select", name: "locataire_id", label: "Dossier locataire associé", value: user.locataire_id || "", options: [{ value: "", label: "Aucun" }, ...state.data.locataires.map(row => ({value:row.id,label:localLabel("locataires",row.id)}))] }] : []),
        { type: "checkbox", name: "actif", label: "Compte actif", value: user.actif }
      );
    }
    openModal(`Gérer ${user.nom}`, formHtml(fields, "", "saveUser"));
  }

  function openNewTenantAccess() {
    if (!canManageUsers()) return toast("Gestion des utilisateurs réservée à Michel Bidal.");
    if (!tenantPortalSchemaReady()) return toast("La base doit d’abord être préparée pour le portail locataire.");
    if (!state.data.locataires.length) return toast("Ajoutez d’abord le dossier locataire dans l’onglet Locataires.");
    openModal("Créer un accès locataire", formHtml([
      { type: "email", name: "email", label: "Adresse e-mail de connexion", value: "", required: true, autocomplete: "email" },
      { name: "nom", label: "Nom affiché", value: "", required: true },
      { type: "select", name: "locataire_id", label: "Dossier locataire", value: "", required: true,
        options: [{value:"",label:"Choisir un locataire"}, ...state.data.locataires.map(row => ({value:row.id,label:localLabel("locataires",row.id)}))] },
      { type: "hidden", name: "role", value: "tenant" },
      { type: "hidden", name: "actif", value: "true" }
    ], "", "saveUser"));
  }

  function openUserPassword(email) {
    if (!canManageUsers()) return toast("Gestion des utilisateurs réservée à Michel Bidal.");
    email = decodeURIComponent(email);
    const user = state.users.find((item) => item.email.toLowerCase() === email.toLowerCase());
    if (!user || !user.actif) return toast("Active d’abord ce compte avant de définir son mot de passe.");
    openModal(`Définir le mot de passe · ${user.nom}`, `<div class="notice info">Le mot de passe sera transmis de façon sécurisée à Supabase. Communique-le à l’utilisateur par téléphone ou par un canal distinct du courriel.</div>${formHtml([
      { type: "hidden", name: "email", value: user.email },
      { type: "password", name: "password", label: "Nouveau mot de passe (12 caractères minimum)", value: "", min: "12", required: true, autocomplete: "new-password" },
      { type: "password", name: "confirm_password", label: "Confirmer le mot de passe", value: "", min: "12", required: true, autocomplete: "new-password" }
    ], "", "saveUserPassword")}`);
  }

  async function saveUserPassword(form) {
    if (!canManageUsers() || !sb || !form.reportValidity()) return;
    const submit = form.querySelector('[type="submit"]');
    const email = String(form.elements.email.value || "").trim().toLowerCase();
    const password = String(form.elements.password.value || "");
    const user = state.users.find((item) => item.email.toLowerCase() === email);
    if (!user || !user.actif) return toast("Utilisateur actif introuvable.");
    if (password.length < 12) return toast("Choisis un mot de passe d’au moins 12 caractères.");
    if (password !== form.elements.confirm_password.value) return toast("Les deux mots de passe ne correspondent pas.");
    submit.disabled = true;
    try {
      const { error } = await sb.functions.invoke("admin-set-user-password", { body: { email, password } });
      if (error) throw error;
      form.reset();
      closeModal();
      toast("Mot de passe défini. Communique-le à l’utilisateur par un canal sécurisé.");
    } catch (error) {
      toast(error.message || "Impossible de définir le mot de passe.");
    } finally {
      submit.disabled = false;
    }
  }

  async function saveUser(form) {
    if (!canManageUsers() || !form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    const email = String(data.email || "").trim().toLowerCase();
    const current = state.users.find((user) => user.email.toLowerCase() === email);
    if (!current) {
      if (!tenantPortalSchemaReady()) return toast("La base doit d’abord être préparée pour le portail locataire.");
      const tenantId = String(data.locataire_id || "");
      if (!email || !String(data.nom || "").trim() || data.role !== "tenant" || !tenantId) {
        return toast("Renseignez l’e-mail, le nom et le dossier du locataire.");
      }
      if (state.users.some(user => user.role === "tenant" && user.locataire_id === tenantId)) {
        return toast("Ce dossier locataire possède déjà un compte.");
      }
      try {
        const { error } = await sb.from("app_users").insert({
          email, nom: String(data.nom).trim(), role: "tenant", locataire_id: tenantId, actif: true
        });
        if (error) throw error;
        closeModal();
        await loadUsers();
        toast("Accès créé. Définissez son mot de passe dans la liste.");
      } catch (error) {
        toast(error.message || "Création du compte impossible.");
      }
      return;
    }
    const isSelf = email === String(state.profile?.email || "").toLowerCase();
    const role = isSelf ? current.role : String(data.role || "lecture");
    const actif = isSelf ? true : !!form.elements.actif.checked;
    const locataireId = role === "tenant" ? String(data.locataire_id || "") : null;
    if (role === "tenant" && !locataireId) return toast("Associez ce compte à un dossier locataire.");
    if (role === "tenant" && state.users.some(user => user.role === "tenant" && user.locataire_id === locataireId && user.email.toLowerCase() !== email)) {
      return toast("Ce dossier locataire possède déjà un compte.");
    }
    const demotesAdmin = current.role === "admin" && current.actif && (!actif || role !== "admin");
    if (demotesAdmin && state.users.filter((user) => user.role === "admin" && user.actif).length <= 1) {
      return toast("Impossible de désactiver le dernier administrateur.");
    }
    try {
      const update = { nom: String(data.nom || "").trim(), role, actif };
      if (tenantPortalSchemaReady()) update.locataire_id = locataireId;
      const { error } = await sb.from("app_users").update(update).eq("email", email);
      if (error) throw error;
      closeModal();
      await loadUsers();
      toast("Droits utilisateur enregistrés.");
    } catch (error) { toast(error.message || "Enregistrement impossible."); }
  }

  async function sendUserPasswordLink(email) {
    if (!canManageUsers() || !sb) return;
    email = decodeURIComponent(email);
    const user = state.users.find((item) => item.email.toLowerCase() === String(email).toLowerCase());
    if (!user || !user.actif) return toast("Active d’abord ce compte avant d’envoyer un lien.");
    if (!confirm(`Envoyer un lien de réinitialisation à ${user.email} ?`)) return;
    try {
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      const { error } = await sb.auth.resetPasswordForEmail(user.email, { redirectTo });
      if (error) throw error;
      toast("Lien de mot de passe envoyé à " + user.email + ".");
    } catch (error) { toast(error.message || "Envoi du lien impossible."); }
  }

  function renderTravauxScreen() {
    setTitle("Travaux");
    return `<div class="desktop-wrap">${renderTravaux()}</div>`;
  }

  const travauxTvaRates = ["5.5","10","20"];

  function travauxTtc(t, field, ht) {
    if (ht == null) return null;
    const d = t.detail || travauxDetails(t);
    if (Number.isFinite(d.devis_ttc) && (field === "devis" || (field === "estime" && Number(ht) === d.devis_ht))) return d.devis_ttc;
    if (Number(ht) === 0) return 0;
    return travauxTvaRates.includes(String(d.tva_travaux)) ? round2(Number(ht) * (1 + Number(d.tva_travaux)/100)) : null;
  }

  function travauxMontant(ht, ttc, partial = false) {
    return `${ht == null ? "—" : euro(ht)}<div class="table-sub">${ttc == null ? "TTC à préciser" : euro(ttc)+" TTC"+(partial?" (partiel)":"")}</div>`;
  }

  function workSchedule(t) {
    return {annee:Number((t.detail || travauxDetails(t)).annee) || Number(String(t.date_prevue || "").slice(0,4)) || null,date:t.date_prevue || null};
  }

  function workScheduleHistory(detail) {
    return Array.isArray(detail.reports) ? detail.reports : [];
  }

  function activeWorkReports(history) {
    const active = [];
    for (const event of history) {
      if (event.type === "report") active.push(event);
      else if (event.type === "annulation") active.pop();
    }
    return active;
  }

  function sameWorkSchedule(a,b) { return a.annee === b.annee && a.date === b.date; }

  function canReportWork(t) {
    return !["entretien","etude"].includes((t.detail || travauxDetails(t)).rubrique) &&
      !/soldé|payé|paye|abandonn|réalisé|realise|réceptionné|facturé/i.test(t.statut || "") &&
      !(Number(t.montant_reel)>0) && workSchedule(t).annee >= 2000;
  }

  function workReportInfo(t) {
    const history = workScheduleHistory(t.detail);
    const initial = history[0]?.avant.annee;
    if (!initial) return "";
    return `<div class="table-sub">Prévu initialement en ${initial}</div><details class="works-details"><summary>Historique des reports (${history.length})</summary><ul>${history.map(event=>`<li>${escapeHtml(fmtDate(event.date))} · ${event.type==="annulation"?"Annulation":"Report"} : ${event.avant.annee}${event.avant.date?" ("+escapeHtml(fmtDate(event.avant.date))+")":""} → ${event.apres.annee}${event.apres.date?" ("+escapeHtml(fmtDate(event.apres.date))+")":""}${event.motif?" · "+escapeHtml(event.motif):""}</li>`).join("")}</ul></details>`;
  }

  function renderTravaux() {
    const all = state.data.travaux.map(t => ({ ...t, detail: travauxDetails(t) })).filter(t => !["entretien","etude"].includes(t.detail.rubrique));
    const yearOf = t => String(workSchedule(t).annee || "Non programme");
    const years = [...new Set(all.flatMap(t=>[yearOf(t),...workScheduleHistory(t.detail).map(e=>String(e.avant.annee))]))].sort();
    const reportsFrom = year => all.filter(t=>yearOf(t)!==year && activeWorkReports(workScheduleHistory(t.detail)).some(e=>String(e.avant.annee)===year));
    const reportTrace = year => {
      const reports = reportsFrom(year);
      return reports.length ? `<details class="works-details"><summary>${reports.length} report${reports.length===1?"":"s"} vers une autre année</summary><ul>${reports.map(t=>`<li>${escapeHtml(t.titre)} → ${escapeHtml(yearOf(t))}</li>`).join("")}</ul></details>` : "";
    };
    const statuses = [...new Set([...travauxStatuses, ...all.map(t => t.statut)])];
    const query = state.travauxSearch.toLocaleLowerCase("fr");
    const rows = all.filter(t => (!state.travauxYear || yearOf(t) === state.travauxYear) &&
      (!state.travauxStatus || t.statut === state.travauxStatus) &&
      (!state.travauxOrigin || travauxOrigin(t) === state.travauxOrigin) &&
      (!query || [t.titre, t.description, t.entreprise, t.detail.localisation, t.detail.notes].join(" ").toLocaleLowerCase("fr").includes(query)))
      .sort((a, b) => String(a.detail.annee || 9999).localeCompare(String(b.detail.annee || 9999)) || String(a.priorite).localeCompare(String(b.priorite)));
    const closed = t => /Soldé|Payé|Paye|Abandonn|Realise|Réceptionné/.test(t.statut);
    const amounts = [
      ["Estimation","estime",t=>t.montant_estime],
      ["Devis","devis",t=>t.detail.devis_ht],
      ["Réalisé","reel",t=>t.montant_reel]
    ];
    const lineAmount = (t,field,get) => travauxMontant(get(t),travauxTtc(t,field,get(t)));
    const totalAmount = (group,field,get) => {
      const entries = group.filter(t=>get(t)!=null);
      const values = entries.map(t=>travauxTtc(t,field,get(t)));
      const known = values.filter(v=>v!==null);
      const subtotal = known.length && (!values.includes(null) || known.some(v=>v>0)) ? round2(known.reduce((s,v)=>s+v,0)) : null;
      return travauxMontant(entries.length ? round2(entries.reduce((s,t)=>s+Number(get(t)),0)) : null,subtotal,known.length!==values.length);
    };
    const mobileAmounts = get => `<div class="works-amounts">${amounts.map(([label,field,read])=>`<div><span>${label} HT</span><div>${get(field,read)}</div></div>`).join("")}</div>`;
    const actions = t => {
      const last = activeWorkReports(workScheduleHistory(t.detail)).at(-1);
      return adminHtml(`<div class="actions"><button onclick="App.openTravaux('${t.id}')">Modifier</button>${canReportWork(t)?`<button onclick="App.openWorkReport('${t.id}')">Reporter</button>`:""}${last && canReportWork(t) && sameWorkSchedule(workSchedule(t),last.apres)?`<button onclick="App.openWorkReport('${t.id}',true)">Annuler le dernier report</button>`:""}<button class="danger" onclick="App.deleteTravaux('${t.id}')">Supprimer</button></div>`);
    };
    const card = t => `<div class="row">
      <div class="row-main"><div><div class="row-title">${escapeHtml(t.titre)}</div><div class="row-sub">${escapeHtml(t.detail.localisation || localLabel("locaux", t.local_id) || "General")}</div></div><span class="chip">${escapeHtml(yearOf(t))}</span></div>
      <div class="chips"><span class="chip ${/^P[12]|Critique|Urgente/.test(t.priorite) ? "red" : "orange"}">${escapeHtml(t.priorite)}</span><span class="chip ${closed(t) ? "green" : ""}">${escapeHtml(t.statut)}</span></div>
      ${mobileAmounts((field,get)=>lineAmount(t,field,get))}
      ${travauxNotesHtml(t)}
      ${workReportInfo(t)}
      ${actions(t)}
    </div>`;
    return `
      <div class="cards works-cards">
        <div class="card"><small>Opérations à suivre</small><strong>${rows.filter(t => !closed(t)).length}</strong></div>
        ${amounts.map(([label,field,get])=>`<div class="card"><small>${label} HT</small><div>${totalAmount(rows,field,get)}</div></div>`).join("")}
      </div>
      <div class="panel travaux-programmation">
        <div class="panel-head"><h3>Programmation par année</h3></div>
        <div class="table-wrap desktop-table"><table class="data-table works-summary"><thead><tr><th>Année cible</th><th>Opérations</th><th>Estimation HT</th><th>Devis HT</th><th>Réalisé HT</th></tr></thead><tbody>${years.map(y => {
          const group = all.filter(t => yearOf(t) === y);
          return `<tr data-annee="${escapeHtml(y)}"><td><button class="table-action" onclick="App.filterTravaux('travauxYear','${escapeHtml(y)}')">${escapeHtml(y)}</button></td><td>${group.length}${reportTrace(y)}</td>${amounts.map(([,field,get])=>`<td>${totalAmount(group,field,get)}</td>`).join("")}</tr>`;
        }).join("")}</tbody></table></div>
        <div class="list mobile-list">${years.map(y => {
          const group = all.filter(t => yearOf(t) === y);
          return `<div class="row" data-annee="${escapeHtml(y)}"><div class="row-main"><button class="table-action" onclick="App.filterTravaux('travauxYear','${escapeHtml(y)}')">${escapeHtml(y)}</button><span>${group.length} opérations</span></div>${reportTrace(y)}${mobileAmounts((field,get)=>totalAmount(group,field,get))}</div>`;
        }).join("")}</div>
      </div>
      <div class="panel works-panel">
        <div class="panel-head"><h3>${rows.length} travaux du bâtiment</h3>${adminHtml(`<button class="primary" onclick="App.openTravaux()">Ajouter</button>`)}</div>
        <div class="toolbar works-filters">
          <select aria-label="Origine des travaux" onchange="App.filterTravaux('travauxOrigin',this.value)"><option value="">Toutes les origines</option>${Object.entries(travauxOrigins).map(([value,label])=>`<option value="${value}" ${state.travauxOrigin===value?"selected":""}>${label}</option>`).join("")}</select>
          <input type="search" aria-label="Rechercher des travaux" placeholder="Rechercher travaux, lieu, entreprise" value="${escapeHtml(state.travauxSearch)}" onchange="App.filterTravaux('travauxSearch',this.value)">
          <select aria-label="Année travaux" onchange="App.filterTravaux('travauxYear',this.value)"><option value="">Toutes les années</option>${years.map(y=>`<option ${state.travauxYear===y?"selected":""}>${escapeHtml(y)}</option>`).join("")}</select>
          <select aria-label="Statut travaux" onchange="App.filterTravaux('travauxStatus',this.value)"><option value="">Tous les statuts</option>${statuses.map(s=>`<option ${state.travauxStatus===s?"selected":""}>${escapeHtml(s)}</option>`).join("")}</select>
        </div>
        <div class="table-wrap desktop-table"><table class="data-table works-table"><thead><tr><th>Année</th><th>Travaux / lieu</th><th>Priorité</th><th>Avancement</th><th>Estim. HT</th><th>Devis HT</th><th>Réel HT</th><th>Actions</th></tr></thead><tbody>${rows.map(t=>`<tr><td><strong>${escapeHtml(workSchedule(t).annee || "À définir")}</strong></td><td><strong>${escapeHtml(t.titre)}</strong><div class="table-sub">${escapeHtml(t.detail.localisation || localLabel("locaux", t.local_id))}</div>${travauxNotesHtml(t)}</td><td><span class="chip ${/^P[12]/.test(t.priorite)?"red":""}">${escapeHtml(t.priorite)}</span></td><td>${escapeHtml(t.statut)}</td>${amounts.map(([,field,get])=>`<td class="num">${lineAmount(t,field,get)}</td>`).join("")}<td>${workReportInfo(t)}${actions(t)}</td></tr>`).join("")}</tbody></table>${!rows.length?'<div class="empty">Aucune opération pour ces filtres</div>':""}</div>
        <div class="list mobile-list">${rows.length?rows.map(card).join(""):'<div class="empty">Aucune opération pour ces filtres</div>'}</div>
      </div>`;
  }

  const entretienCategories = { menage: "Ménage et nettoyage", chaudiere: "Entretien chaudière", espaces_verts: "Espaces verts", relevage: "Poste de relevage", incendie: "Défense incendie", autre: "Autre entretien" };
  const entretienFrequences = ["Ponctuel", "Hebdomadaire", "Mensuel", "Trimestriel", "Semestriel", "Annuel"];
  const travauxOrigins = {nouveau:"Nouveau / imprévu",base:"Base Matthieu",acte_avant_gerance:"Déjà acté avant ma gérance"};
  const travauxStatuses = ["0 - À chiffrer", "1 - Devis demandé", "2 - Devis reçu", "3 - Validé propriétaire", "4 - OS émis", "5 - En cours", "6 - Réceptionné", "7 - Soldé / Payé", "X - Reporté", "X - Abandonné"];

  function entretienForecast(rows, currentYear) {
    const byYear = new Map();
    const unplanned = [];
    const bucket = year => {
      if (!byYear.has(year)) byYear.set(year, {year, recurring:0, oneOff:0, billed:0, billedTtc:0, unconfirmed:0});
      return byYear.get(year);
    };
    for (let year=currentYear; year<=currentYear+2; year++) bucket(year);
    const entries = rows.map(t => {
      const d = t.detail || travauxDetails(t);
      const planned = Number(String(t.date_prevue || "").slice(0,4)) || Number(d.annee) || 0;
      const actual = money(t.montant_reel);
      const billedYear = actual ? Number(String(d.date_document || t.date_realisation || "").slice(0,4)) || planned : 0;
      return {t,d,planned,actual,billedYear};
    });
    for (const {planned,billedYear} of entries) {
      if (planned) bucket(planned);
      if (billedYear) bucket(billedYear);
    }
    for (const {t,d,planned,actual,billedYear} of entries) {
      if (billedYear) {
        bucket(billedYear).billed += actual;
        bucket(billedYear).billedTtc += maintenanceTtc(actual,d.montant_document_ttc);
      }
      const recurring = entretienFrequences.includes(d.entretien_frequence) && d.entretien_frequence !== "Ponctuel";
      const pending = money(d.budget_indique);
      const estimate = money(t.montant_estime) || money(d.devis_ht);
      const cancelled = /^X\s*-|abandonn|reporté/i.test(t.statut || "");
      if (actual && !billedYear) unplanned.push({title:t.titre, amount:actual, basis:"HT facturé"});
      if (cancelled || d.entretien_exclure_budget === true || (!estimate && !pending) || (!recurring && actual)) continue;
      const years = recurring
        ? [...byYear.keys()].filter(y => y >= Math.max(currentYear,planned || Number(String(d.date_document || "").slice(0,4))))
        : planned ? [planned] : [];
      if (!years.length && !billedYear) unplanned.push({title:t.titre, amount:pending || estimate, basis:pending ? "HT/TTC à préciser" : "HT"});
      for (const year of years) {
        const total = bucket(year);
        if (pending) {
          if (year !== billedYear) total.unconfirmed += pending;
        } else {
          // Keep the annual target, without counting an already invoiced amount twice.
          total[recurring ? "recurring" : "oneOff"] += year === billedYear ? Math.max(0,estimate-actual) : estimate;
        }
      }
    }
    return {years:[...byYear.values()].sort((a,b)=>a.year-b.year).map(r=>({...r,total:round2(r.recurring+r.oneOff+r.billed)})), unplanned};
  }

  function entretienAnnualDefaults() {
    const rows = state.data.travaux.map(t=>({...t,detail:travauxDetails(t)})).filter(t=>t.detail.rubrique==="entretien");
    const current = Number(currentMonth().slice(0,4));
    const byYear = new Map();
    const put = (year,key,field,value) => {
      if (!byYear.has(year)) byYear.set(year,{posts:{}});
      const posts = byYear.get(year).posts;
      if (!posts[key]) posts[key] = {prevision:null,reel:null};
      posts[key][field] = round2(value) || null;
    };
    for (const key of Object.keys(entretienCategories)) {
      const group = rows.filter(t=>(t.detail.entretien_categorie || "autre")===key);
      for (const row of entretienForecast(group,current).years) {
        put(row.year,key,"reel",row.billed);
        put(row.year,key,"reel_ttc",row.billedTtc);
      }
      // Project the original budget independently from invoices and actual spending.
      for (const row of entretienForecast(group.map(t=>({...t,montant_reel:0})),current).years) put(row.year,key,"prevision",row.recurring+row.oneOff);
    }
    return byYear;
  }

  function renderEntretienUnassigned(rows) {
    const {unplanned} = entretienForecast(rows,Number(currentMonth().slice(0,4)));
    const pending = rows.filter(t=>money(t.detail.budget_indique) && !t.detail.entretien_exclure_budget);
    const notes = [
      ...pending.map(t=>({title:t.titre,amount:money(t.detail.budget_indique),basis:"HT/TTC à préciser"})),
      ...unplanned.filter(r=>r.basis!=="HT/TTC à préciser")
    ];
    return notes.length ? `<div class="notice info"><strong>Montants des fiches à préciser · hors total HT</strong><ul>${notes.map(r=>`<li>${escapeHtml(r.title)} : ${euro(r.amount)} (${r.basis})</li>`).join("")}</ul></div>` : "";
  }

  function renderEntretien() {
    setTitle("Entretien");
    const all = state.data.travaux.map(t => ({...t, detail: travauxDetails(t)})).filter(t => t.detail.rubrique === "entretien");
    const rows = all.filter(t => !state.entretienCategorie || t.detail.entretien_categorie === state.entretienCategorie)
      .sort((a,b) => String(a.date_prevue || "9999").localeCompare(String(b.date_prevue || "9999")) || a.titre.localeCompare(b.titre,"fr"));
    const label = t => entretienCategories[t.detail.entretien_categorie] || "À classer";
    const date = t => fmtDate(t.date_prevue) || (t.detail.annee ? `${t.detail.annee} · date à définir` : "À définir");
    const amount = t => Number(t.montant_reel) || (t.detail.devis_ht ?? t.montant_estime);
    const ttcAmount = t => maintenanceTtc(amount(t),t.montant_reel || t.detail.devis_ht!=null ? t.detail.montant_document_ttc : undefined);
    const place = t => t.detail.localisation || localLabel("locaux", t.local_id);
    const actions = t => adminHtml(`<div class="actions"><button class="table-action" onclick="App.openTravaux('${t.id}')">Modifier</button><button class="danger" onclick="App.deleteTravaux('${t.id}')">Supprimer</button></div>`);
    return `<div class="desktop-wrap">${renderAnnualLedger("entretien")}${renderEntretienUnassigned(all)}<section class="panel works-panel entretien-details">
      <div class="panel-head"><h3>Suivi de l’entretien</h3>${adminHtml('<button class="primary" onclick="App.openTravaux()">Ajouter</button>')}</div>
      <div class="toolbar"><select aria-label="Catégorie d’entretien" onchange="App.filterTravaux('entretienCategorie',this.value)"><option value="">Toutes les catégories</option>${Object.entries(entretienCategories).map(([key,value]) => `<option value="${key}" ${state.entretienCategorie===key?"selected":""}>${value}</option>`).join("")}</select></div>
      ${rows.length ? `<div class="table-wrap desktop-table"><table class="data-table"><thead><tr><th>Prestation</th><th>Catégorie / fréquence</th><th>Prestataire</th><th>Date prévue</th><th>Avancement</th><th>Montant HT</th><th>Montant TTC</th><th>Actions</th></tr></thead><tbody>
      ${rows.map(t => `<tr><td><strong>${escapeHtml(t.titre)}</strong><div class="table-sub">${escapeHtml(place(t))}</div>${travauxNotesHtml(t)}</td><td>${escapeHtml(label(t))}<div class="table-sub">${escapeHtml(t.detail.entretien_frequence || "À définir")}</div></td><td>${escapeHtml(t.entreprise || "—")}</td><td>${escapeHtml(date(t))}</td><td>${escapeHtml(t.statut)}</td><td class="num">${euro(amount(t))}</td><td class="num">${euro(ttcAmount(t))}</td><td>${actions(t)}</td></tr>`).join("")}
      </tbody></table></div><div class="list mobile-list">${rows.map(t => `<div class="row"><div class="row-title">${escapeHtml(t.titre)}</div><div class="row-sub">${escapeHtml(place(t))}</div><div class="chips"><span class="chip">${escapeHtml(label(t))}</span><span class="chip">${escapeHtml(t.detail.entretien_frequence || "Fréquence à définir")}</span></div><div class="row-sub">Date prévue : ${escapeHtml(date(t))}</div><div>${escapeHtml(t.statut)} · ${euro(amount(t))} HT · ${euro(ttcAmount(t))} TTC</div>${travauxNotesHtml(t)}${actions(t)}</div>`).join("")}</div>` : '<div class="empty">Aucune prestation dans cette catégorie</div>'}
    </section></div>`;
  }

  function travauxDetails(row) {
    try {
      const d = JSON.parse(row.observations || "{}");
      if (d.version_travaux) return d;
    } catch (error) {}
    return { annee: row.date_prevue ? Number(row.date_prevue.slice(0,4)) : null, localisation: "", notes: row.observations || "", devis_ht: null };
  }

  const etudeStatuses = ["À étudier","En cours","Terminée","Reportée","Abandonnée"];

  function etudePeriod(detail) {
    const start = fmtDate(detail.etude_debut);
    const end = fmtDate(detail.etude_fin);
    if (start && end) return `Du ${start} au ${end}`;
    if (start) return `À partir du ${start}`;
    return end ? `Échéance : ${end}` : detail.etude_periode || "À définir";
  }

  function renderEtudes() {
    setTitle("Études");
    const query = state.etudeRecherche.toLocaleLowerCase("fr");
    const rows = state.data.travaux.map(t=>({...t,detail:travauxDetails(t)}))
      .filter(t=>t.detail.rubrique==="etude" && !t.detail.etude_travaux_id && [t.titre,t.description,t.detail.localisation,t.detail.etude_observations].join(" ").toLocaleLowerCase("fr").includes(query))
      .sort((a,b)=>String(a.detail.etude_fin || "9999").localeCompare(String(b.detail.etude_fin || "9999")) || a.titre.localeCompare(b.titre,"fr"));
    const amount = value => value == null ? "Non renseigné" : euro(value)+" HT";
    return `<section class="desktop-wrap panel works-panel etudes-panel">
      <div class="panel-head"><h3>Études à mener</h3>${adminHtml('<button class="primary" onclick="App.openEtude()">Ajouter une étude</button>')}</div>
      <div class="toolbar"><input type="search" aria-label="Rechercher une étude" placeholder="Rechercher une étude" value="${escapeHtml(state.etudeRecherche)}" onchange="App.filterEtudes(this.value)"></div>
      <div class="list">${rows.length ? rows.map(t=>{
        const d=t.detail;
        return `<article class="row"><div class="row-main"><div><div class="row-title">${escapeHtml(t.titre)}</div><div class="row-sub">${escapeHtml([d.localisation || localLabel("locaux",t.local_id),t.entreprise].filter(Boolean).join(" · "))}</div></div><span class="chip">${escapeHtml(t.statut)}</span></div>
          <div><strong>Problématique</strong><div class="row-sub">${escapeHtml(t.description || "À préciser")}</div></div>
          <div class="works-amounts"><span>Période<b>${escapeHtml(etudePeriod(d))}</b></span><span>Coût estimé<b>${d.etude_cout_estime_ht==null && d.etude_cout_indique ? euro(d.etude_cout_indique)+" (HT/TTC à préciser)" : amount(d.etude_cout_estime_ht)}</b></span><span>Coût réel<b>${amount(d.etude_cout_reel_ht)}</b></span></div>
          <details class="works-details"><summary>Observations détaillées</summary><p>${escapeHtml(d.etude_observations || d.notes || "Aucune observation")}</p>${d.note_matt?`<p><b>Annotation Matthieu :</b> ${escapeHtml(d.note_matt)}</p>`:""}</details>
          ${adminHtml(`<div class="actions"><button onclick="App.openEtude('${t.id}')">Modifier</button></div>`)}
        </article>`;
      }).join("") : '<div class="empty">Aucune étude</div>'}</div>
    </section>`;
  }

  function travauxOrigin(row) {
    const d = row.detail || travauxDetails(row);
    return Object.hasOwn(travauxOrigins,d.origine) ? d.origine : (String(d.source_key || "").startsWith("ruvelon_travaux_v2_") ? "base" : "nouveau");
  }

  function travauxNotesHtml(t) {
    const d = t.detail || travauxDetails(t);
    const ppi = Object.entries(d.ppi || {}).filter(([,value])=>Number(value)).map(([year,value])=>`${year} : ${euro(value)} HT`).join(" / ");
    const origin = travauxOrigin(t);
    const originBadge = `<div class="chips"><span class="chip ${origin==="nouveau"?"orange":""}">${travauxOrigins[origin]}</span>${!d.annee && !t.date_prevue?'<span class="chip">Date à définir</span>':""}</div>`;
    return originBadge + `<details class="works-details"><summary>Détail / décisions</summary><p>${escapeHtml(t.description || "")}</p>${d.note_matt?`<p><b>Annotation Matthieu :</b> ${escapeHtml(d.note_matt)}</p>`:""}${d.notes?`<p>${escapeHtml(d.notes)}</p>`:""}${d.imputation?`<p><b>Imputation :</b> ${escapeHtml(d.imputation)}</p>`:""}${ppi?`<p><b>PPI du fichier :</b> ${escapeHtml(ppi)}</p>`:""}<p>${escapeHtml(t.entreprise || "")}${t.date_realisation?` · Réception : ${fmtDate(t.date_realisation)}`:""}</p></details>`;
  }

  function renderRemunerationScreen() {
    setTitle("Rémunération");
    return `<div class="desktop-wrap">${renderAnnualKmDeclaration()}${renderRemuneration()}</div>`;
  }

  function renderAnnualKmDeclaration() {
    const row = state.data.declarations_comptables_gerant.find((item) => Number(item.annee) === Number(state.year));
    const amountCard = `<div class="card annual-declaration-card-content"><small>Frais kilométriques déclarés au comptable</small><strong>${euro(row?.montant_frais_km)}</strong><span>${row ? "Cliquer pour consulter ou modifier" : "Cliquer pour saisir le montant réel annuel"}</span></div>`;
    const clickableAmount = state.isAdmin
      ? `<button type="button" class="annual-declaration-card" aria-label="Saisir ou modifier les frais kilométriques annuels déclarés au comptable" onclick="App.openAnnualKmDeclaration()">${amountCard}</button>`
      : amountCard;
    return `<section class="panel annual-accounting-panel">
      <div class="panel-head"><h3>Déclaration annuelle réelle au comptable · ${escapeHtml(state.year)}</h3>${adminHtml(`<button class="primary" onclick="App.openAnnualKmDeclaration()">${row ? "Modifier la déclaration" : "Saisir la déclaration"}</button>`)}</div>
      <div class="notice info">Saisir ici le montant annuel réellement déclaré au comptable. Il est imputé au compte courant associé, séparément du suivi mensuel avec Matthieu. Ne pas inclure des sommes déjà comptées en frais km SCI.</div>
      <div class="cards">
        ${clickableAmount}
        <div class="card"><small>Transmission</small><strong>${row?.transmis ? "Transmis" : row ? "À transmettre" : "À renseigner"}</strong><span>${row?.date_transmission ? `Le ${fmtDate(row.date_transmission)}` : ""}</span></div>
      </div>
      ${row?.reference ? `<p class="table-sub">Référence / observation : ${escapeHtml(row.reference)}</p>` : ""}
    </section>`;
  }

  function annualKmDeclarationForm(row) {
    return `<form data-action="saveAnnualKmDeclaration" class="form-grid">
      <input type="hidden" name="id" value="${escapeHtml(row.id || "")}">
      <label>Année<input type="number" name="annee" min="2000" max="2100" value="${escapeHtml(row.annee || state.year)}" required></label>
      <label>Montant réel déclaré au comptable (€)<input type="number" name="montant_frais_km" min="0" step="0.01" value="${escapeHtml(row.montant_frais_km || 0)}" required></label>
      <label>Date de transmission<input type="date" name="date_transmission" value="${escapeHtml(row.date_transmission || "")}"></label>
      <label class="intervention-billing">Déclaration transmise<span class="intervention-check"><input type="checkbox" name="transmis" ${row.transmis ? "checked" : ""}></span></label>
      <label class="field-full">Référence / observation<input name="reference" value="${escapeHtml(row.reference || "")}" placeholder="Annexe ou justificatif remis au comptable"></label>
      <div class="notice info field-full">Le montant est ajouté une seule fois au compte courant associé, indépendamment du suivi mensuel avec Matthieu. Exclure les sommes déjà comptabilisées en frais km SCI.</div>
      <div class="form-actions field-full"><button class="secondary" type="button" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Enregistrer la déclaration</button></div>
    </form>`;
  }

  function monthLabel(value) {
    if (!value) return "";
    const date = new Date(`${String(value).slice(0, 7)}-15T12:00:00`);
    return date.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  }

  function parseRemunerationDetails(row) {
    const fallback = {
      version: 1,
      encaissements: [],
      interventions: [],
      primes: [],
      notes: ""
    };
    const raw = String(row && row.observations || "").trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && Number(parsed.version) >= 1) {
          return {
            version: 1,
            encaissements_source: parsed.encaissements_source || "manuel",
            encaissements_manuel_volontaire: parsed.encaissements_manuel_volontaire === true,
            encaissements: Array.isArray(parsed.encaissements) ? parsed.encaissements : [],
            interventions: Array.isArray(parsed.interventions) ? parsed.interventions : [],
            primes: Array.isArray(parsed.primes) ? parsed.primes : [],
            notes: String(parsed.notes || "")
          };
        }
      } catch (error) {
        fallback.notes = raw;
      }
    }
    if (Number(row && row.encaissements_ht) > 0) {
      fallback.encaissements.push({
        local: "",
        locataire: "Total mensuel",
        loyer_ht: Number(row.encaissements_ht) || 0,
        encaissement_ht: Number(row.encaissements_ht) || 0,
        observations: ""
      });
    }
    return fallback;
  }

  function remunerationMonthValues(row) {
    const primesBrutes = round2((Number(row.prime_edl) || 0) + (Number(row.prime_responsabilite) || 0));
    return {
      brut: Number(row.remuneration_brute_7pc) || round2((Number(row.encaissements_ht) || 0) * 0.07),
      net: Number(row.remuneration_apres_abattement) || round2((Number(row.encaissements_ht) || 0) * 0.07 * 0.70),
      primesBrutes,
      primes: round2(primesBrutes * 0.70),
      fraisKm: Number(row.frais_km) || round2((Number(row.km) || 0) * (Number(row.bareme_km) || 0.636)),
      total: Number(row.total_compte_courant) || 0
    };
  }

  function pointedReceipts(month, previous = {}) {
    const rows = state.data.loyers_mensuels.filter(r => String(r.mois).slice(0, 7) === String(month).slice(0, 7));
    if (!rows.length) {
      const sameMonth = String(previous.mois).slice(0, 7) === String(month).slice(0, 7);
      const savedHabitual = sameMonth ? sum(parseRemunerationDetails(previous).encaissements, "loyer_ht") || Number(previous.encaissements_ht) || 0 : 0;
      const leases = state.data.baux.filter(b => b.statut === "Actif" && !isSecondaryBail(b) && b.date_debut <= monthEndDate(month) && (!b.date_fin || b.date_fin >= monthDate(month)));
      const habitual = money(savedHabitual || sum(leases, "loyer_ht"));
      return [{ locataire: "Total du mois", loyer_ht: habitual, encaissement_ht: habitual, observations: "Sans pointage : encaissement supposé égal au loyer HT habituel." }];
    }
    const paidHt = round2(rows.reduce((total, r) => {
      const expected = Math.max(0, Number(r.total_attendu) || 0);
      const paid = Math.min(expected, Math.max(0, Number(r.total_paye) || 0));
      const ht = Math.max(0, Number(r.loyer_ht) || 0);
      return total + (expected > 0 ? round2(ht * paid / expected) : 0);
    }, 0));
    return [{ locataire: "Total du mois", loyer_ht: sum(rows, "loyer_ht"), encaissement_ht: paidHt, observations: "Totaux du pointage mensuel, hors TVA et charges." }];
  }

  function remunerationReceiptSource(row) {
    const details = parseRemunerationDetails(row);
    if (details.encaissements_source === "manuel" && details.encaissements_manuel_volontaire) return "manuel";
    return "pointage";
  }

  async function syncPointedRemuneration() {
    if (!state.isAdmin) return;
    let changed = false;
    for (const row of state.data.remuneration_gerant) {
      const details = parseRemunerationDetails(row);
      if (remunerationReceiptSource(row) !== "pointage") continue;
      const receipts = pointedReceipts(row.mois, row);
      const ht = sum(receipts, "encaissement_ht");
      if (ht === Number(row.encaissements_ht) && JSON.stringify(receipts) === JSON.stringify(details.encaissements)) continue;
      details.encaissements = receipts;
      await dbSave("remuneration_gerant", { ...row, encaissements_ht: ht, observations: JSON.stringify(details) });
      changed = true;
    }
    if (changed) state.data.remuneration_gerant = await dbList("remuneration_gerant");
  }

  function isVisit(line) {
    return line.motif_deplacement === "visite" || /visit/i.test(String(line.activite || ""));
  }

  function travelTotals(interventions, rate) {
    const kmTotal = round2(interventions.reduce((s, l) => s + numberValue(l.km), 0));
    const km = round2(interventions.filter(l => !isVisit(l) && !l.non_facturable).reduce((s, l) => s + numberValue(l.km), 0));
    const kmPerso = round2(kmTotal - km);
    return { km, kmTotal, kmPerso, fraisKm: round2(km * rate), fraisPerso: round2(kmPerso * PERSONAL_VEHICLE_COST_PER_KM), coutDeplacements: round2(kmTotal * PERSONAL_VEHICLE_COST_PER_KM) };
  }

  function savedTravel(row) {
    const saved = parseRemunerationDetails(row).interventions.map(l => ({ ...l, activite: "", motif_deplacement: "", non_facturable: l.non_facturable === true || l.motif_deplacement === "visite" }));
    return travelTotals(saved, Number(row.bareme_km) || 0.636);
  }

  function renderRemuneration() {
    const rows = state.data.remuneration_gerant.filter((r) => String(r.annee) === String(state.year)).sort((a, b) => String(a.mois).localeCompare(String(b.mois)));
    const declaration = state.data.declarations_comptables_gerant.find((item) => Number(item.annee) === Number(state.year));
    const total = round2(sum(rows, "total_compte_courant") + Number(declaration?.montant_frais_km || 0));
    const ht = sum(rows, "encaissements_ht");
    const net = sum(rows, "remuneration_apres_abattement");
    const primesBrutes = round2(sum(rows, "prime_edl") + sum(rows, "prime_responsabilite"));
    const primes = round2(primesBrutes * 0.70);
    const fraisKm = sum(rows, "frais_km");
    const heures = sum(rows, "heures");
    const autres = sum(rows, "autres_frais");
    const perso = round2(rows.reduce((s, r) => s + savedTravel(r).fraisPerso, 0));
    const kmPerso = round2(rows.reduce((s, r) => s + savedTravel(r).kmPerso, 0));
    return `
      <div class="panel">
        <div class="panel-head"><h3>Suivi remuneration gerant</h3>${adminHtml(`<button class="primary" onclick="App.openRemuneration()">Saisir un mois</button>`)}</div>
        <div class="toolbar"><input type="number" value="${state.year}" onchange="App.setYear(this.value)">${adminHtml(`<button class="secondary" onclick="App.prepareRemunerationYear()">Creer mois</button><button class="primary" onclick="App.exportKilometresPdf()">Justificatif km PDF</button>`)}</div>
        <div class="cards remuneration-cards">
          <div class="card"><small>HT encaisse</small><strong>${euro(ht)}</strong></div>
          <div class="card"><small>Rémunération nette de base · hors primes et km</small><strong>${euro(net)}</strong><span>70 % de la rémunération brute</span></div>
          <div class="card"><small>Primes nettes après abattement de 30 %</small><strong>${euro(primes)}</strong><span>Brut : ${euro(primesBrutes)}</span></div>
          <div class="card"><small>Frais km SCI ajoutés au compte courant</small><strong>${euro(fraisKm)}</strong></div>
          <div class="card orange"><small>Déplacements à ma charge · 0,47 €/km</small><strong>${euro(perso)}</strong><span>${kmPerso.toFixed(1)} km à ma charge</span></div>
          <div class="card"><small>Heures</small><strong>${heures.toFixed(2)}</strong></div>
          <div class="card green"><small>Total inscrit au compte courant</small><strong>${euro(total)}</strong><span>Nette de base + primes + frais km SCI${rows.some(r=>r.autres_frais_inclus_total) ? " + autres frais cochés" : ""}</span></div>
        </div>
      <div class="notice info remuneration-explanation"><strong>À lire :</strong> les primes sont nettes après abattement de 30 %. La déclaration réelle des frais km au comptable est annuelle et affichée dans le volet ci-dessus ; son montant s’ajoute au total annuel du compte courant, pas aux lignes mensuelles.</div>
        ${String(state.year) === "2026" && autres ? `<div class="notice info">Autres frais 2026 : ${euro(autres)} indiques pour memoire et exclus du compte courant.</div>` : ""}
        <div class="table-wrap desktop-table remuneration-table">
          <table class="data-table">
            <thead><tr><th>Mois</th><th class="num">HT encaissé</th><th class="num">Brute 7 %</th><th class="num">Nette de base</th><th class="num">Primes nettes</th><th class="num">Frais km SCI</th><th class="num">Autres frais</th><th class="num">Total compte courant</th><th class="num">Heures</th><th></th></tr></thead>
            <tbody>${rows.map((r) => {
              const values = remunerationMonthValues(r);
              return `<tr>
                <td><strong>${escapeHtml(monthLabel(r.mois))}</strong></td>
                <td class="num">${euro(r.encaissements_ht)}</td>
                <td class="num">${euro(values.brut)}</td>
                <td class="num">${euro(values.net)}<div class="table-sub">hors primes et km</div></td>
                <td class="num">${euro(values.primes)}<div class="table-sub">Brut ${euro(values.primesBrutes)} · abattement 30 %</div></td>
                <td class="num">${euro(values.fraisKm)}<div class="table-sub">À ma charge : ${savedTravel(r).kmPerso.toFixed(1)} km · ${euro(savedTravel(r).fraisPerso)}</div></td>
                <td class="num">${euro(r.autres_frais)}<div class="table-sub">${r.autres_frais_inclus_total ? "inclus" : "hors total"}</div></td>
                <td class="num"><strong>${euro(values.total)}</strong><div class="table-sub">nette + primes + frais km déclarés</div></td>
                <td class="num">${Number(r.heures || 0).toFixed(2)}</td>
                <td>${adminHtml(`<button class="table-action" onclick="App.openRemuneration('${r.id}')">Detail</button>`)}</td>
              </tr>`;
            }).join("")}</tbody>
            ${rows.length ? `<tfoot><tr><th>Total ${escapeHtml(state.year)}</th><th class="num">${euro(ht)}</th><th></th><th class="num">${euro(net)}</th><th class="num">${euro(primes)}</th><th class="num">${euro(fraisKm)}</th><th class="num">${euro(autres)}</th><th class="num">${euro(sum(rows, "total_compte_courant"))}</th><th class="num">${heures.toFixed(2)}</th><th></th></tr></tfoot>` : ""}
          </table>
        </div>
        <div class="list mobile-list">${rows.length ? rows.map((r) => {
          const values = remunerationMonthValues(r);
          return `<div class="row">
            <div class="row-main"><div><div class="row-title">${escapeHtml(monthLabel(r.mois))}</div><div class="row-sub">HT ${euro(r.encaissements_ht)} - ${Number(r.heures || 0).toFixed(2)} h</div></div><div class="row-amount">${euro(values.total)}</div></div>
            <div class="chips"><span class="chip">Nette ${euro(values.net)}</span><span class="chip">Primes ${euro(values.primes)}</span><span class="chip">Km SCI ${Number(r.km) || 0}</span><span class="chip ${r.autres_frais_inclus_total ? "orange" : ""}">Autres ${euro(r.autres_frais)}</span></div>
            <div class="row-sub">À ma charge : ${savedTravel(r).kmPerso.toFixed(1)} km · ${euro(savedTravel(r).fraisPerso)} (0,47 €/km)</div>
            ${adminHtml(`<div class="actions"><button onclick="App.openRemuneration('${r.id}')">Ouvrir le detail</button></div>`)}
          </div>`;
        }).join("") : `<div class="empty">Aucune ligne pour ${state.year}</div>`}</div>
      </div>`;
  }

  function sum(rows, field) {
    return round2(rows.reduce((total, r) => total + (Number(r[field]) || 0), 0));
  }

  function daysUntil(date) {
    if (!date) return 9999;
    const due = new Date(`${String(date).slice(0, 10)}T12:00:00`);
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    return Math.ceil((due - now) / 86400000);
  }

  async function generateRents() {
    if (!ensureAdminAction()) return;
    const rows = getMonthRows();
    if (rows.length && !confirm(`Il existe deja ${rows.length} ligne(s) pour ${state.month}. Ajouter seulement les baux manquants ?`)) return;
    const existingByBail = new Set(rows.map((r) => r.bail_id).filter(Boolean));
    const baux = activeBaux().filter((b) => !existingByBail.has(b.id));
    for (const b of baux) {
      const base = loyerFromBail(b.id);
      if (!base) continue;
      await dbSave("loyers_mensuels", {
        mois: monthDate(state.month),
        ...base,
        total_paye: 0,
        facture_meg_faite: false,
        paiement_controle: false
      });
    }
    await refresh(`Lignes creees : ${baux.length}`);
  }

  function loyerFromBail(bailId) {
    const b = state.data.baux.find((x) => x.id === bailId);
    if (!b) return null;
    const loyerHt = money(b.loyer_ht);
    const tva = money(loyerHt * (Number(b.tva) || 0) / 100);
    const loyerTtc = money(loyerHt + tva);
    const charges = money(b.charges_mensuelles);
    return {
      bail_id: b.id,
      local_id: b.local_id || "",
      locataire_id: b.locataire_id || "",
      loyer_ht: loyerHt,
      tva,
      loyer_ttc: loyerTtc,
      charges_mensuelles: charges,
      total_attendu: money(loyerTtc + charges)
    };
  }

  function bailOptions(emptyLabel) {
    return [{ value: "", label: emptyLabel || "Choisir" }].concat(activeBaux().map((b) => {
      const d = loyerFromBail(b.id);
      return {
        value: b.id,
        label: `${localLabel("locataires", b.locataire_id)} - ${localLabel("locaux", b.local_id)} - ${euro(d ? d.total_attendu : 0)}`
      };
    }));
  }

  async function refresh(message) {
    await loadAll();
    await syncPointedRemuneration();
    render();
    if (message) toast(message);
  }

  function openModal(title, html) {
    $("#modal-title").textContent = title;
    $("#modal-body").innerHTML = html;
    const form = $("#modal-body").querySelector("form[data-action]");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const action = form.dataset.action || "save";
        if (action === "saveRemuneration") await window.App.saveRemuneration(form);
        else if (action === "saveAnnualKmDeclaration") await window.App.saveAnnualKmDeclaration(form);
        else if (action === "savePassword") await window.App.savePassword(form);
        else if (action === "saveUser") await window.App.saveUser(form);
        else if (action === "saveUserPassword") await window.App.saveUserPassword(form);
        else if (action === "saveReport") await window.App.saveReport(form);
        else if (action === "saveContribution") await window.App.saveContribution(form);
        else if (action === "saveAnnual") await window.App.saveAnnual(form);
        else if (action === "saveEnergyExpense") await window.App.saveEnergyExpense(form);
        else if (action === "savePropertyTax") await window.App.savePropertyTax(form);
        else if (action === "saveTaxAllocation") await window.App.saveTaxAllocation(form);
        else if (action === "saveEtude") await window.App.saveEtude(form);
        else if (action === "saveWorkReport") await window.App.saveWorkReport(form);
        else if (action === "saveEdlVisit") await window.App.saveEdlVisit(form);
        else if (action === "saveEdlRoom") await window.App.saveEdlRoom(form);
        else if (action === "saveEdlMeter") await window.App.saveEdlMeter(form);
        else if (action === "saveEdlIntervention") await window.App.saveEdlIntervention(form);
        else await window.App.save(form.dataset.table, form);
      });
    }
    $("#modal").hidden = false;
  }

  function closeModal() {
    if (state.edlCameraStream) {
      state.edlCameraStream.getTracks().forEach((track) => track.stop());
      state.edlCameraStream = null;
    }
    $("#modal").hidden = true;
    $("#modal-body").innerHTML = "";
  }

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  function formHtml(fields, table, actionName) {
    return `
      <form id="edit-form" class="form-grid" data-table="${escapeHtml(table || "")}" data-action="${escapeHtml(actionName || "save")}">
        ${fields.map(fieldHtml).join("")}
        <div class="form-actions">
          <button class="secondary" type="button" onclick="App.closeModal()">Annuler</button>
          <button class="primary" type="submit">Enregistrer</button>
        </div>
      </form>
    `;
  }

  function fieldHtml(f) {
    const attrs = fieldAttrs(f);
    if (f.type === "info") return `<div class="notice info field-full">${escapeHtml(f.text || "")}</div>`;
    if (f.type === "action") return `<div class="field-full"><button class="secondary" type="button" onclick="${escapeHtml(f.onclick || "")}">${escapeHtml(f.label)}</button></div>`;
    if (f.type === "hidden") return `<input type="hidden" name="${f.name}" value="${escapeHtml(f.value)}" ${attrs}>`;
    if (f.type === "select") {
      return `<label>${escapeHtml(f.label)}<select name="${f.name}" ${attrs}>${f.options.map((o) => `<option value="${escapeHtml(o.value)}" ${String(o.value) === String(f.value || "") ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}</select></label>`;
    }
    if (f.type === "textarea") return `<label class="field-full">${escapeHtml(f.label)}<textarea name="${f.name}" ${attrs}>${escapeHtml(f.value || "")}</textarea></label>`;
    if (f.type === "checkbox") return `<label class="notice info"><input type="checkbox" name="${f.name}" value="true" ${f.value ? "checked" : ""} ${attrs}> ${escapeHtml(f.label)}</label>`;
    if (f.type === "password") return `<label>${escapeHtml(f.label)}<span class="password-input-wrap"><input type="password" name="${f.name}" value="${escapeHtml(f.value ?? "")}" ${attrs}><button class="password-toggle" type="button" aria-pressed="false" onclick="App.togglePasswordVisibility(this)">Afficher</button></span></label>`;
    return `<label>${escapeHtml(f.label)}<input type="${f.type || "text"}" name="${f.name}" value="${escapeHtml(f.value ?? "")}" ${attrs}></label>`;
  }

  function fieldAttrs(f) {
    return [
      f.step ? `step="${escapeHtml(f.step)}"` : "",
      f.autocomplete ? `autocomplete="${escapeHtml(f.autocomplete)}"` : "",
      f.min !== undefined ? `min="${escapeHtml(f.min)}"` : "",
      f.readonly ? "readonly" : "",
      f.required ? "required" : "",
      f.onchange ? `onchange="${escapeHtml(f.onchange)}"` : "",
      f.oninput ? `oninput="${escapeHtml(f.oninput)}"` : ""
    ].filter(Boolean).join(" ");
  }

  function remunerationLineHtml(kind, row) {
    const r = row || {};
    const removeButton = `<button class="detail-remove" type="button" title="Retirer cette ligne" aria-label="Retirer cette ligne" onclick="App.removeRemunerationLine(this)">×</button>`;
    if (kind === "encaissements") {
      return `<div class="detail-line encaissement-line" data-detail-kind="encaissements">
        ${removeButton}
        <label>Local<input data-field="local" value="${escapeHtml(r.local || "")}"></label>
        <label>Locataire<input data-field="locataire" value="${escapeHtml(r.locataire || "")}"></label>
        <label>Loyer HT habituel<input type="number" step="0.01" min="0" data-field="loyer_ht" value="${escapeHtml(r.loyer_ht || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
        <label>Encaissement reel HT<input type="number" step="0.01" min="0" data-field="encaissement_ht" value="${escapeHtml(r.encaissement_ht || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
        <label class="detail-note">Observation<input data-field="observations" value="${escapeHtml(r.observations || "")}"></label>
      </div>`;
    }
    if (kind === "interventions") {
      const activities = [...new Set(["Comptabilité", "Gestion locataire", "Gestion entreprise travaux", "Facturation loyers", "Rédaction baux", "Rédaction reçu", "Gestion divers", "Intervention travaux", "Visite de local", r.activite].filter(Boolean))];
      return `<div class="detail-line intervention-line" data-detail-kind="interventions">
        <div class="intervention-fields intervention-inline">
        <label>Date<input type="date" data-field="date" value="${escapeHtml(String(r.date || "").slice(0, 10))}"></label>
        <label>Temps passé (heures)<input type="number" step="0.25" min="0" data-field="heures" value="${escapeHtml(r.heures || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
        <label>Activité<select data-field="activite" onchange="App.recalcRemunerationForm(this.form)"><option value="">Choisir</option>${activities.map(a=>`<option value="${escapeHtml(a)}" ${a===r.activite?"selected":""}>${escapeHtml(a)}</option>`).join("")}</select></label>
        <label>Local<input data-field="local" value="${escapeHtml(r.local || "")}"></label>
        <label>Motif<select data-field="motif_deplacement" onchange="App.recalcRemunerationForm(this.form)"><option value="autre" ${r.motif_deplacement!=="visite"?"selected":""}>Autre intervention</option><option value="visite" ${r.motif_deplacement==="visite"?"selected":""}>Visite de local</option></select></label>
        <label>Km aller-retour<input type="number" step="0.1" min="0" data-field="km" value="${escapeHtml(r.km || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
        <label class="intervention-billing">Non facturable SCI<span class="intervention-check"><input type="checkbox" data-field="non_facturable" ${r.non_facturable?"checked":""} onchange="App.recalcRemunerationForm(this.form)"></span></label>${removeButton}
        </div>
        <details class="intervention-extra" ${r.autres_frais || r.observations?"open":""}><summary>Frais et observation · SCI <strong data-travel="sci"></strong> · À ma charge <strong data-travel="perso"></strong></summary>
        <div class="intervention-fields intervention-notes"><label>Autres frais (€)<input type="number" step="0.01" min="0" data-field="autres_frais" value="${escapeHtml(r.autres_frais || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label><label>Observation<input data-field="observations" value="${escapeHtml(r.observations || "")}"></label></div></details>
      </div>`;
    }
    const situations = [
      ["Sans interruption", "Sans interruption - 100%"],
      ["Interruption moins 1 mois", "Interruption < 1 mois - 50%"],
      ["Interruption plus 1 mois", "Interruption > 1 mois - 25%"],
      ["Montant manuel", "Montant manuel"]
    ];
    const selected = r.situation || "Sans interruption";
    return `<div class="detail-line prime-line" data-detail-kind="primes">
      ${removeButton}
      <label>Date<input type="date" data-field="date" value="${escapeHtml(String(r.date || "").slice(0, 10))}"></label>
      <label>Local<input data-field="local" value="${escapeHtml(r.local || "")}"></label>
      <label>Type<input data-field="type" value="${escapeHtml(r.type || "Entree")}"></label>
      <label>Loyer HT de reference<input type="number" step="0.01" min="0" data-field="loyer_reference" value="${escapeHtml(r.loyer_reference || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
      <label>Situation<select data-field="situation" onchange="App.recalcRemunerationForm(this.form)">${situations.map((option) => `<option value="${option[0]}" ${option[0] === selected ? "selected" : ""}>${option[1]}</option>`).join("")}</select></label>
      <label>Prime<input type="number" step="0.01" min="0" data-field="prime" value="${escapeHtml(r.prime || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
      <label class="detail-note">Observation<input data-field="observations" value="${escapeHtml(r.observations || "")}"></label>
    </div>`;
  }

  function remunerationFormHtml(row) {
    const r = row || {};
    const details = parseRemunerationDetails(r);
    const encaissements = details.encaissements.length ? details.encaissements : [{}];
    const interventions = details.interventions.length ? details.interventions : [{}];
    const primes = details.primes.length ? details.primes : [{}];
    const receiptSource = remunerationReceiptSource(r);
    return `<form id="edit-form" class="remuneration-form" data-table="remuneration_gerant" data-action="saveRemuneration">
      <input type="hidden" name="id" value="${escapeHtml(r.id || "")}">
      <input type="hidden" name="bareme_km" value="${escapeHtml(r.bareme_km || 0.636)}">
      <div class="detail-month-head">
        <label>Mois<input type="month" name="mois" value="${escapeHtml(String(r.mois || monthDate(state.month)).slice(0, 7))}" required onchange="App.recalcRemunerationForm(this.form)"></label>
        <label>Encaissements HT<select name="encaissements_source" onchange="App.recalcRemunerationForm(this.form)"><option value="pointage" ${receiptSource==="pointage"?"selected":""}>Automatique depuis le pointage MEG</option><option value="manuel" ${receiptSource==="manuel"?"selected":""}>Saisie manuelle (dérogation)</option></select></label>
        <label>Prime responsabilite<input type="number" step="0.01" min="0" name="prime_responsabilite" value="${escapeHtml(r.prime_responsabilite || 0)}" oninput="App.recalcRemunerationForm(this.form)"></label>
      </div>

      <section class="detail-section">
        <div class="detail-section-head"><div><span>1</span><h4>Encaissements HT du mois</h4></div><button type="button" class="secondary" onclick="App.addRemunerationLine('encaissements', this.form)">Ajouter</button></div>
        <div class="detail-list" data-detail-list="encaissements">${encaissements.map((line) => remunerationLineHtml("encaissements", line)).join("")}</div>
      </section>

      <section class="detail-section">
        <div class="detail-section-head"><div><span>2</span><h4>Interventions et temps passe</h4></div><button type="button" class="secondary" onclick="App.addRemunerationLine('interventions', this.form)">Ajouter</button></div>
        <div class="detail-list" data-detail-list="interventions">${interventions.map((line) => remunerationLineHtml("interventions", line)).join("")}</div>
      </section>

      <section class="detail-section">
        <div class="detail-section-head"><div><span>3</span><h4>Etats des lieux et primes</h4></div><button type="button" class="secondary" onclick="App.addRemunerationLine('primes', this.form)">Ajouter</button></div>
        <div class="detail-list" data-detail-list="primes">${primes.map((line) => remunerationLineHtml("primes", line)).join("")}</div>
      </section>

      <section class="detail-section recap-section">
        <div class="detail-section-head"><div><span>4</span><h4>Recapitulatif automatique</h4></div></div>
        <div class="recap-grid">
          <div><small>Encaissements HT</small><strong data-recap="encaissements">0.00 EUR</strong></div>
          <div><small>Total loyers HT du mois</small><strong data-recap="factures_ht">0.00 EUR</strong></div>
          <div><small>Brute 7%</small><strong data-recap="brute">0.00 EUR</strong></div>
          <div><small>Nette de base après abattement · hors primes et km</small><strong data-recap="nette">0.00 EUR</strong></div>
          <div><small>Heures</small><strong data-recap="heures">0.00</strong></div>
          <div><small>Frais km remboursés par la SCI · inclus au total</small><strong data-recap="frais_km">0.00 EUR</strong></div>
          <div><small>Km aller-retour totaux</small><strong data-recap="km_total">0</strong></div>
          <div><small>Km facturables SCI</small><strong data-recap="km_sci">0</strong></div>
          <div><small>Km à ma charge</small><strong data-recap="km_perso">0</strong></div>
          <div><small>Déplacements personnels · exclus du total</small><strong data-recap="frais_perso">0.00 EUR</strong></div>
          <div><small>Coût véhicule total estimé · information</small><strong data-recap="cout_deplacements">0.00 EUR</strong></div>
          <div><small>Primes saisies en brut</small><strong data-recap="primes">0.00 EUR</strong></div>
          <div><small>Abattement sur primes · 30 %</small><strong data-recap="prime_abattement">0.00 EUR</strong></div>
          <div><small>Primes nettes ajoutées au compte courant</small><strong data-recap="prime_nette">0.00 EUR</strong></div>
          <div><small>Autres frais · ajoutés seulement si cochés</small><strong data-recap="autres">0.00 EUR</strong></div>
          <div class="recap-total"><small>Total porté au compte courant = nette de base + primes nettes + km SCI</small><strong data-recap="total">0.00 EUR</strong></div>
        </div>
        <label class="notice info"><input type="checkbox" name="autres_frais_inclus_total" value="true" ${r.autres_frais_inclus_total ? "checked" : ""} onchange="App.recalcRemunerationForm(this.form)"> Integrer les autres frais au total</label>
      </section>

      <section class="detail-section">
        <div class="detail-section-head"><div><span>5</span><h4>Observations du mois</h4></div></div>
        <textarea name="detail_notes" rows="4">${escapeHtml(details.notes)}</textarea>
      </section>

      <div class="form-actions sticky-actions">
        <button class="secondary" type="button" onclick="App.closeModal()">Annuler</button>
        <button class="primary" type="submit">Enregistrer le mois</button>
      </div>
    </form>`;
  }

  function collectDetailLines(form, kind) {
    return [...form.querySelectorAll(`[data-detail-kind="${kind}"]`)].map((line) => {
      const result = {};
      line.querySelectorAll("[data-field]").forEach((field) => {
        result[field.dataset.field] = field.type === "checkbox" ? field.checked : field.type === "number" ? numberValue(field.value) : String(field.value || "").trim();
      });
      return result;
    }).filter((row) => Object.entries(row).some(([key, value]) => !["non_facturable", "motif_deplacement"].includes(key) && (typeof value === "number" ? value !== 0 : value !== "")));
  }

  function numberValue(value) {
    return round2(Number(value) || 0);
  }

  function remunerationDetailTotals(form, updatePrimeInputs) {
    const encaissements = collectDetailLines(form, "encaissements");
    const interventions = collectDetailLines(form, "interventions");
    const primeElements = [...form.querySelectorAll('[data-detail-kind="primes"]')];
    const primes = primeElements.map((line) => {
      const reference = numberValue(line.querySelector('[data-field="loyer_reference"]').value);
      const situation = line.querySelector('[data-field="situation"]').value;
      const primeInput = line.querySelector('[data-field="prime"]');
      const calculated = situation === "Montant manuel" ? numberValue(primeInput.value) : round2(reference * primeRate(situation));
      if (updatePrimeInputs && situation !== "Montant manuel") primeInput.value = calculated.toFixed(2);
      const result = {};
      line.querySelectorAll("[data-field]").forEach((field) => {
        result[field.dataset.field] = field.type === "number" ? numberValue(field.value) : String(field.value || "").trim();
      });
      result.prime = calculated;
      return result;
    }).filter((row) => row.date || row.local || row.loyer_reference || row.prime || row.observations || (row.type && row.type !== "Entree"));
    const encaissementsHt = round2(encaissements.reduce((total, line) => total + numberValue(line.encaissement_ht), 0));
    const heures = round2(interventions.reduce((total, line) => total + numberValue(line.heures), 0));
    const autresFrais = round2(interventions.reduce((total, line) => total + numberValue(line.autres_frais), 0));
    const primeEdl = round2(primes.reduce((total, line) => total + numberValue(line.prime), 0));
    const primeResponsabilite = numberValue(form.elements.prime_responsabilite.value);
    const primeBruteTotale = round2(primeEdl + primeResponsabilite);
    const primeNetteTotale = round2(primeBruteTotale * 0.70);
    const baremeKm = Number(form.elements.bareme_km.value) || 0.636;
    const travel = travelTotals(interventions, baremeKm);
    const { km, fraisKm } = travel;
    const brute = round2(encaissementsHt * 0.07);
    const nette = round2(brute * 0.70);
    const total = round2(
      encaissementsHt * 0.07 * 0.70 +
      km * baremeKm +
      primeNetteTotale +
      (form.elements.autres_frais_inclus_total.checked ? autresFrais : 0)
    );
    return { encaissements, interventions, primes, encaissementsHt, heures, ...travel, autresFrais, primeEdl, primeResponsabilite, primeBruteTotale, primeNetteTotale, baremeKm, brute, nette, total };
  }

  function readForm(form) {
    const fd = new FormData(form);
    const data = {};
    for (const [k, v] of fd.entries()) data[k] = v;
    form.querySelectorAll('input[type="checkbox"]').forEach((el) => { data[el.name] = el.checked; });
    return data;
  }

  function options(table, emptyLabel) {
    const rows = state.data[table] || [];
    return [{ value: "", label: emptyLabel || "-" }].concat(rows.map((r) => ({ value: r.id, label: localLabel(table, r.id) })));
  }

  function seedLocalIfEmpty() {
    if (localRead("locaux").length || localRead("locataires").length) return;
    const localId = uid();
    const locataireId = uid();
    localWrite("locaux", [{ id: localId, code_local: "E1", designation: "Local exemple", statut: "Loue", loyer_ht: 500, tva_loyer: 0, loyer_ttc: 500, charges_mensuelles: 50 }]);
    localWrite("locataires", [{ id: locataireId, type: "Particulier", nom: "DUPONT", prenom: "Jean", statut: "Actif" }]);
    localWrite("baux", [{ id: uid(), local_id: localId, locataire_id: locataireId, type_bail: "Commercial", date_debut: "2026-01-01", date_fin: "2026-12-31", loyer_ht: 500, tva: 0, charges_mensuelles: 50, statut: "Actif", renouvellement_auto: false }]);
  }

  async function notifyDeadlines() {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const rows = expiringBaux();
    const revisions = rentRevisionAlerts();
    if ((!rows.length && !revisions.length) || sessionStorage.getItem("ruvelon_notified_baux") === today()) return;
    const urgent = rows.filter((b) => b._deadline.level === "expired" || b._deadline.level === "three").length;
    const warning = rows.filter((b) => b._deadline.level === "six").length;
    const parts = [];
    if (urgent) parts.push(`${urgent} urgent(s) ou a moins de 3 mois`);
    if (warning) parts.push(`${warning} entre 3 et 6 mois`);
    if (revisions.length) {
      const details = revisions.map((b) => {
        const tenant = localLabel("locataires", b.locataire_id) || "Preneur";
        const timing = b._revisionDays === 0 ? "aujourd'hui" : b._revisionDays < 0 ? "en retard" : `dans ${b._revisionDays} j`;
        return `${tenant} (${localLabel("locaux", b.local_id)}) ${timing}`;
      });
      parts.push(`Revisions de loyer : ${details.join(", ")}`);
    }
    new Notification("SCI RUVELON - echeances", { body: parts.join(" ; ") });
    sessionStorage.setItem("ruvelon_notified_baux", today());
  }

  window.App = {
    closeModal,
    togglePasswordVisibility(button) {
      const input = button?.parentElement?.querySelector('input[type="password"], input[type="text"]');
      if (!input) return;
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      button.textContent = visible ? "Masquer" : "Afficher";
      button.setAttribute("aria-pressed", String(visible));
      button.setAttribute("aria-label", `${visible ? "Masquer" : "Afficher"} le mot de passe`);
    },
    async toggleEdlTerrain() {
      if (!state.isAdmin || !state.user?.id || !sb || state.localMode) return toast("Activation impossible : connectez-vous en ligne avec un compte administrateur.");
      try {
        state.edlEnabled = await window.EdLTerrain.setEnabled(!state.edlEnabled, true);
        if (state.edlEnabled) {
          await window.EdLTerrain.cacheUserContext(state.profile);
          const persisted = await window.EdLTerrain.requestPersistence();
          updateUserChrome();
          toast(persisted ? "Mode terrain activé et stockage persistant accordé." : "Mode terrain activé. Le navigateur peut gérer l’espace local.");
        } else {
          updateUserChrome();
          if (state.route === "etats-lieux") state.route = "plus";
          render();
          toast("Mode terrain désactivé sur cet appareil. Les dossiers locaux sont conservés.");
        }
        if (state.route === "plus") render();
      } catch (error) { toast(error.message || "Activation impossible."); }
    },
    openEdlForm(localId = "", tenantId = "", bailId = "", type = "Entrée") {
      if (!state.edlEnabled || !state.isAdmin) return toast("Mode terrain non activé.");
      const localOptions = state.data.locaux.map((row) => `<option value="${escapeHtml(row.id)}" ${row.id === localId ? "selected" : ""}>${escapeHtml(row.code_local)} · ${escapeHtml(row.designation || "")}</option>`).join("");
      const selectedTenant = state.data.locataires.find((row) => row.id === tenantId);
      const tenantOptions = state.data.locataires.map((row) => `<option value="${escapeHtml(row.id)}" ${row.id === tenantId ? "selected" : ""}>${escapeHtml(localLabel("locataires", row.id))}</option>`).join("");
      const bailOptions = state.data.baux.filter((row) => !["Archive", "Resilie"].includes(row.statut)).map((row) => `<option value="${escapeHtml(row.id)}" ${row.id === bailId ? "selected" : ""}>${escapeHtml(localLabel("locataires", row.locataire_id))} · ${escapeHtml(localLabel("locaux", row.local_id))} · ${fmtDate(row.date_debut)} à ${fmtDate(row.date_fin)}</option>`).join("");
      openModal("Préparer une visite hors connexion", `<div class="notice info">Les informations du local, du bail et du preneur sont copiées dans un dossier local isolé à votre compte. Elles ne seront envoyées au serveur qu’après synchronisation.</div><form class="form-grid" data-action="saveEdlVisit"><label>Type<select id="edl-visit-type" name="type" onchange="App.toggleEdlManualTenant(this.value)"><option ${type === "Entrée" ? "selected" : ""}>Entrée</option><option ${type === "Sortie" ? "selected" : ""}>Sortie</option></select></label><label>Date<input type="date" name="date" value="${today()}" required></label><label class="field-full">Bail (facultatif)<select name="bail_id"><option value="">Sans bail / à rattacher</option>${bailOptions}</select></label><label>Local<select name="local_id" required><option value="">Choisir un local</option>${localOptions}</select></label><label>Preneur<select id="edl-tenant-select" name="tenant_id" onchange="App.syncEdlManualTenant(this.value)"><option value="">Choisir un preneur</option><option value="a_communiquer">À communiquer · saisie manuelle</option>${tenantOptions}</select></label><div id="edl-manual-tenant-fields" class="form-grid field-full" ${type === "Entrée" ? "" : "hidden"}><label>Nom<input id="edl-manual-tenant-surname" name="tenant_nom" value="${escapeHtml(selectedTenant?.nom || "")}" ${type === "Entrée" ? "required" : ""}></label><label>Prénom<input id="edl-manual-tenant-firstname" name="tenant_prenom" value="${escapeHtml(selectedTenant?.prenom || "")}" ${type === "Entrée" ? "required" : ""}></label><p class="muted field-full">Ces nom et prénom sont enregistrés dans l’état des lieux, sans créer de fiche locataire.</p></div><label class="field-full"><input type="checkbox" name="prepare_offline" checked> Préparer les données pour une visite hors connexion</label><div class="notice warning field-full">Le stockage hors connexion reste accessible à une personne qui contrôle ce navigateur. Verrouillez le téléphone et ne partagez pas votre session.</div><div class="form-actions"><button class="secondary" type="button" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Créer le brouillon</button></div></form>`);
    },
    toggleEdlManualTenant(type) {
      const fields = $("#edl-manual-tenant-fields");
      const visible = type === "Entrée" || $("#edl-tenant-select")?.value === "a_communiquer";
      if (fields) fields.hidden = !visible;
      fields?.querySelectorAll("input").forEach((input) => { input.required = visible; });
    },
    syncEdlManualTenant(tenantId) {
      const tenant = state.data.locataires.find((row) => row.id === tenantId);
      const surname = $("#edl-manual-tenant-surname");
      const firstName = $("#edl-manual-tenant-firstname");
      if (surname) surname.value = tenantId === "a_communiquer" ? "" : tenant?.nom || "";
      if (firstName) firstName.value = tenantId === "a_communiquer" ? "" : tenant?.prenom || "";
      this.toggleEdlManualTenant($("#edl-visit-type")?.value || "");
    },
    async saveEdlVisit(form) {
      if (!state.edlEnabled || !state.isAdmin || !form.reportValidity()) return;
      const values = new FormData(form);
      const bail = state.data.baux.find((row) => row.id === values.get("bail_id")) || null;
      const local = state.data.locaux.find((row) => row.id === (bail?.local_id || values.get("local_id")));
      const tenantManual = values.get("tenant_id") === "a_communiquer";
      const tenant = tenantManual ? null : state.data.locataires.find((row) => row.id === (bail?.locataire_id || values.get("tenant_id")));
      if (!local) return toast("Sélectionnez un local existant.");
      const manualSurname = String(values.get("tenant_nom") || "").trim();
      const manualFirstName = String(values.get("tenant_prenom") || "").trim();
      const savedTenantName = tenant ? localLabel("locataires", tenant.id) : "Preneur à préciser";
      const tenantName = [manualSurname, manualFirstName].filter(Boolean).join(" ") || savedTenantName;
      const snapshot = {
        local: local ? { id: local.id, code_local: local.code_local, designation: local.designation, niveau: local.niveau, surface_m2: local.surface_m2 } : null,
        tenant: tenant || tenantName !== "Preneur à préciser" ? { id: tenant?.id || null, nom: manualSurname || tenant?.nom || "", prenom: manualFirstName || tenant?.prenom || "", nom_complet: tenantName, mode_saisie: tenantManual ? "À communiquer" : tenant ? "Fiche locataire" : "Saisie manuelle", email: tenant?.email || "", telephone: tenant?.telephone || "", adresse: tenant?.adresse || "" } : null,
        bail: bail ? { id: bail.id, type_bail: bail.type_bail, date_debut: bail.date_debut, date_fin: bail.date_fin, loyer_ht: bail.loyer_ht, charges_mensuelles: bail.charges_mensuelles } : null,
        author: { user_id: state.user.id, nom: state.profile.nom },
        building: { nom: String(local.designation || local.code_local || "Bâtiment à préciser"), adresse: String(local.adresse || "Adresse à compléter") }
      };
      try {
        const row = await window.EdLTerrain.createVisit({ type: values.get("type"), date: values.get("date"), snapshot });
        state.edlCurrent = row;
        state.edlPhotos = [];
        closeModal();
        state.route = "etats-lieux";
        render();
        bindEdlSignatureCanvases();
        toast("Brouillon enregistré sur cet appareil.");
      } catch (error) { toast(error.message || "Création du brouillon impossible."); }
    },
    async editEdl(id) {
      try {
        const source = await window.EdLTerrain.visit(id);
        if (!source || source.deleted_at) return toast("État des lieux introuvable.");
        const row = source.locked ? await window.EdLTerrain.createCorrection(id) : source;
        state.edlCurrent = row;
        await this.loadEdlPhotos(row.id);
        state.route = "etats-lieux";
        render();
        bindEdlSignatureCanvases();
        if (source.locked) toast("Une version corrective est ouverte. L’original signé reste conservé ; les signatures devront être recueillies à nouveau.");
      } catch (error) { toast(error.message || "Ouverture pour modification impossible."); }
    },
    async deleteEdl(id) {
      const row = await window.EdLTerrain.visit(id).catch(() => null);
      if (!row) return toast("État des lieux introuvable.");
      if (!confirm(`Supprimer « ${row.reference} » de la liste ? Le dossier et ses photos seront conservés et restaurables.`)) return;
      try {
        await window.EdLTerrain.softDeleteVisit(id);
        if (state.edlCurrent?.id === id) {
          state.edlCurrent = null;
          state.edlPhotos.forEach((photo) => { if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl); });
          state.edlPhotos = [];
        }
        state.edlVisits = await window.EdLTerrain.visits();
        state.route = "etats-lieux";
        render();
        toast("Dossier supprimé de la liste. Il reste restaurable.");
      } catch (error) { toast(error.message || "Suppression impossible."); }
    },
    async restoreEdl(id) {
      try {
        await window.EdLTerrain.restoreVisit(id);
        state.edlVisits = await window.EdLTerrain.visits();
        render();
        toast("État des lieux restauré.");
      } catch (error) { toast(error.message || "Restauration impossible."); }
    },
    async openEdl(id) {
      try {
        const row = await window.EdLTerrain.visit(id);
        if (!row || row.deleted_at) return toast("Dossier introuvable sur cet appareil.");
        state.edlCurrent = row;
        await this.loadEdlPhotos(id);
        state.route = "etats-lieux";
        render();
        bindEdlSignatureCanvases();
      } catch (error) { toast(error.message || "Ouverture impossible."); }
    },
    async loadEdlPhotos(id) {
      state.edlPhotos.forEach((photo) => { if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl); });
      const rows = await window.EdLTerrain.photos(id);
      state.edlPhotos = rows.map((photo) => ({ ...photo, previewUrl: URL.createObjectURL(photo.blob) }));
    },
    backToEdlList() {
      state.edlCurrent = null;
      state.edlPhotos.forEach((photo) => { if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl); });
      state.edlPhotos = [];
      this.go("etats-lieux");
    },
    async saveEdlNow() {
      if (!state.edlCurrent) return;
      try {
        state.edlCurrent = await window.EdLTerrain.saveVisit(state.edlCurrent);
        render();
        bindEdlSignatureCanvases();
        toast("Brouillon enregistré sur cet appareil.");
      } catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    async updateEdlField(field, value) {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      state.edlCurrent = { ...state.edlCurrent, [field]: value };
      try {
        state.edlCurrent = await window.EdLTerrain.saveVisit(state.edlCurrent);
        toast("Enregistré sur cet appareil.");
      } catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    async updateEdlMetadata(field, value) {
      if (!state.edlCurrent || state.edlCurrent.locked || !["date", "nom", "prenom"].includes(field)) return;
      const updated = structuredClone(state.edlCurrent);
      if (field === "date") updated.date = String(value || updated.date);
      else {
        const tenant = { ...(updated.snapshot.tenant || {}) };
        tenant[field] = String(value || "").trim();
        tenant.nom_complet = [tenant.nom, tenant.prenom].filter(Boolean).join(" ") || "Preneur à préciser";
        updated.snapshot = { ...updated.snapshot, tenant };
      }
      try {
        state.edlCurrent = await window.EdLTerrain.saveVisit(updated);
        render();
        bindEdlSignatureCanvases();
        toast("Informations de la visite modifiées sur cet appareil.");
      } catch (error) { toast(error.message || "Modification impossible."); }
    },
    async setEdlCondition(roomId, itemId, condition) {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      const allowed = ["N", "B", "U", "D", "SO", "NV", ""];
      if (!allowed.includes(condition)) return;
      const updated = structuredClone(state.edlCurrent);
      const item = updated.rooms.find((room) => room.id === roomId)?.items.find((entry) => entry.id === itemId);
      if (!item) return;
      item.condition = condition;
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    async updateEdlItem(roomId, itemId, field, value) {
      if (!state.edlCurrent || state.edlCurrent.locked || !["observation", "functioning"].includes(field)) return;
      const updated = structuredClone(state.edlCurrent);
      const item = updated.rooms.find((room) => room.id === roomId)?.items.find((entry) => entry.id === itemId);
      if (!item) return;
      item[field] = value;
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); toast("Observation enregistrée sur cet appareil."); }
      catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    async updateEdlRoom(roomId, field, value) {
      if (!state.edlCurrent || state.edlCurrent.locked || field !== "name") return;
      const updated = structuredClone(state.edlCurrent);
      const room = updated.rooms.find((entry) => entry.id === roomId);
      if (!room) return;
      room.name = String(value || "Pièce").trim();
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    async setEdlRoomChecked(roomId, checked) {
      const updated = structuredClone(state.edlCurrent);
      const room = updated.rooms.find((entry) => entry.id === roomId);
      if (!room || updated.locked) return;
      if (checked && room.items.some((item) => !item.condition)) return toast("Renseignez un état ou choisissez NV/SO pour chaque élément avant de valider la pièce.");
      room.checked = !!checked;
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    async updateEdlKey(index, field, value) {
      if (!state.edlCurrent || state.edlCurrent.locked || !["given", "returned"].includes(field)) return;
      const updated = structuredClone(state.edlCurrent);
      updated.keys[index][field] = Math.max(0, Math.floor(Number(value) || 0));
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Enregistrement local impossible."); }
    },
    addEdlRoom() {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      openModal("Ajouter une pièce", `<form class="form-grid" data-action="saveEdlRoom"><label class="field-full">Nom de la pièce<input name="name" required maxlength="80" placeholder="Ex. Bureau secondaire"></label><div class="form-actions"><button class="secondary" type="button" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Ajouter</button></div></form>`);
    },
    async saveEdlRoom(form) {
      const name = String(new FormData(form).get("name") || "").trim();
      if (!name || !state.edlCurrent || state.edlCurrent.locked) return;
      const room = { id: uid(), name, type: "Autre", checked: false, items: window.EdLTerrain.scoreItems.map((itemName) => ({ id: uid(), name: itemName, condition: "", observation: "", functioning: "Non vérifié" })) };
      const updated = { ...state.edlCurrent, rooms: [...state.edlCurrent.rooms, room] };
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); closeModal(); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Ajout de la pièce impossible."); }
    },
    addEdlMeter() {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      openModal("Ajouter un relevé de compteur", `<form class="form-grid" data-action="saveEdlMeter"><label>Type<select name="type"><option>Électricité</option><option>Eau</option><option>Gaz</option><option>Sous-compteur</option><option>Autre</option></select></label><label>Référence / numéro de série<input name="reference" maxlength="100"></label><label>Index<input name="index" type="number" min="0" step="any" required></label><label>Unité<input name="unit" value="kWh" maxlength="20"></label><label class="field-full"><input type="checkbox" name="shared"> Compteur partagé (aucune consommation ne sera imputée automatiquement)</label><label class="field-full">Observation<textarea name="observation"></textarea></label><div class="form-actions"><button class="secondary" type="button" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Ajouter le relevé</button></div></form>`);
    },
    async saveEdlMeter(form) {
      if (!form.reportValidity() || !state.edlCurrent || state.edlCurrent.locked) return;
      const values = new FormData(form);
      const updated = { ...state.edlCurrent, meters: [...state.edlCurrent.meters, { type: values.get("type"), reference: String(values.get("reference") || "").trim(), index: Number(values.get("index")), unit: String(values.get("unit") || "").trim(), shared: values.has("shared"), observation: String(values.get("observation") || "").trim(), recorded_at: new Date().toISOString() }] };
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); closeModal(); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Ajout du relevé impossible."); }
    },
    async updateEdlMeter(index, field, value) {
      if (!state.edlCurrent || state.edlCurrent.locked || !["index", "shared", "observation"].includes(field)) return;
      const updated = structuredClone(state.edlCurrent);
      updated.meters[index][field] = field === "index" ? Number(value) : value;
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); }
      catch (error) { toast(error.message || "Enregistrement du compteur impossible."); }
    },
    async openEdlCamera(visitId, element = "Général") {
      const visit = await window.EdLTerrain.visit(visitId);
      if (!visit || visit.locked) return toast("Ce dossier est verrouillé ou introuvable.");
      state.edlCameraElement = element;
      openModal("Photographies de la visite", `<div class="edl-camera"><div class="edl-camera-controls"><label>Élément<select id="edl-camera-element">${["Général", "Plafond", "Murs", "Sol", "Porte", "Fenêtres", "Volets", "Électricité", "Chauffage", "Autre"].map((name) => `<option ${name === element ? "selected" : ""}>${name}</option>`).join("")}</select></label><label>Localisation (facultatif)<input id="edl-camera-location" placeholder="Ex. mur face à l’entrée"></label></div><video id="edl-camera-video" autoplay playsinline muted></video><canvas id="edl-camera-canvas" hidden></canvas><div class="edl-camera-controls"><button class="primary" type="button" onclick="App.captureEdlPhoto('${visitId}')">Prendre une photo</button><span id="edl-camera-count">${Number(visit.photo_count) || 0} photo(s) dans le dossier</span><label class="secondary edl-file-button">Importer depuis la galerie<input type="file" accept="image/*" multiple onchange="App.importEdlPhotos('${visitId}',this)"></label><button class="secondary" type="button" onclick="App.closeModal()">Terminer les photographies</button></div><div class="notice info">Les photos sont conservées sur l’appareil avant synchronisation. L’accès à la caméra peut dépendre des autorisations du navigateur.</div></div>`);
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
        $("#edl-camera-video").hidden = true;
        toast("Caméra directe indisponible ici. Utilisez l’import de la galerie.");
        return;
      }
      try {
        state.edlCameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        $("#edl-camera-video").srcObject = state.edlCameraStream;
      } catch (error) {
        $("#edl-camera-video").hidden = true;
        toast("Caméra refusée ou indisponible. Autorisez-la dans le navigateur ou importez les photos.");
      }
    },
    async captureEdlPhoto(visitId) {
      const video = $("#edl-camera-video");
      const canvas = $("#edl-camera-canvas");
      if (!video || !canvas || !video.videoWidth) return toast("La caméra n’est pas prête.");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d", { alpha: false }).drawImage(video, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.84));
      if (!blob) return toast("La photo n’a pas pu être enregistrée.");
      try {
        const row = await window.EdLTerrain.addPhoto(visitId, blob, { element: $("#edl-camera-element")?.value || state.edlCameraElement, location: $("#edl-camera-location")?.value || "" });
        state.edlCurrent = await window.EdLTerrain.visit(visitId);
        await this.loadEdlPhotos(visitId);
        const count = $("#edl-camera-count");
        if (count) count.textContent = `${state.edlCurrent.photo_count} photo(s) dans le dossier`;
        const thumb = document.createElement("img");
        thumb.className = "edl-camera-thumb";
        thumb.alt = row.element;
        thumb.src = URL.createObjectURL(blob);
        $("#modal-body .edl-camera").appendChild(thumb);
      } catch (error) { toast(error.message || "Enregistrement local de la photo impossible."); }
    },
    async importEdlPhotos(visitId, input) {
      const files = [...(input.files || [])];
      if (!files.length) return;
      try {
        for (const file of files) await window.EdLTerrain.addPhoto(visitId, file, { element: $("#edl-camera-element")?.value || state.edlCameraElement, location: $("#edl-camera-location")?.value || "" });
        state.edlCurrent = await window.EdLTerrain.visit(visitId);
        await this.loadEdlPhotos(visitId);
        const count = $("#edl-camera-count");
        if (count) count.textContent = `${state.edlCurrent.photo_count} photo(s) dans le dossier`;
        toast(`${files.length} photo(s) enregistrée(s) sur cet appareil.`);
      } catch (error) { toast(error.message || "Import local impossible."); }
      finally { input.value = ""; }
    },
    async deleteEdlPhoto(photoId) {
      try {
        const photo = state.edlPhotos.find((row) => row.id === photoId);
        if (!photo || !confirm("Retirer cette photo non synchronisée ?")) return;
        await window.EdLTerrain.deletePhoto(photoId);
        state.edlCurrent = await window.EdLTerrain.visit(state.edlCurrent.id);
        await this.loadEdlPhotos(state.edlCurrent.id);
        render();
        bindEdlSignatureCanvases();
      } catch (error) { toast(error.message || "Retrait impossible."); }
    },
    async saveEdlSignature(role) {
      if (!state.edlCurrent || state.edlCurrent.locked || !["bailleur", "preneur"].includes(role)) return;
      const canvas = document.querySelector(`[data-edl-signature="${role}"]`);
      if (!canvas || !state.edlSignatureDrawn?.has(role)) return toast("Aucun tracé de signature détecté.");
      if (!$(`#edl-sign-consent-${role}`)?.checked) return toast("Le signataire doit confirmer avoir lu le document avant de signer.");
      const name = String($(`#edl-signer-${role}`)?.value || "").trim();
      if (!name) return toast("Renseignez le nom du signataire.");
      const signature = { role, name, quality: String($(`#edl-quality-${role}`)?.value || "").trim(), image_data_url: canvas.toDataURL("image/png"), signed_at_device: new Date().toISOString(), consent: true };
      const updated = structuredClone(state.edlCurrent);
      updated.signatures = [...updated.signatures.filter((row) => row.role !== role), signature];
      updated.signature_outcomes[role] = "";
      try {
        state.edlCurrent = await window.EdLTerrain.saveVisit(updated);
        state.edlSignatureDrawn.delete(role);
        render();
        bindEdlSignatureCanvases();
        toast("Signature enregistrée localement. Elle n’est pas certifiée.");
      } catch (error) { toast(error.message || "Signature non enregistrée."); }
    },
    async clearEdlSignature(role) {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      const updated = structuredClone(state.edlCurrent);
      updated.signatures = updated.signatures.filter((row) => row.role !== role);
      try {
        state.edlCurrent = await window.EdLTerrain.saveVisit(updated);
        state.edlSignatureDrawn?.delete(role);
        render();
        bindEdlSignatureCanvases();
      } catch (error) { toast(error.message || "Signature non effacée."); }
    },
    async setEdlSignatureOutcome(role, value) {
      if (!state.edlCurrent || state.edlCurrent.locked || !["bailleur", "preneur"].includes(role)) return;
      if (!["", "refus", "absent", "differee"].includes(value)) return;
      const updated = structuredClone(state.edlCurrent);
      updated.signatures = updated.signatures.filter((row) => row.role !== role);
      updated.signature_outcomes[role] = value;
      try { state.edlCurrent = await window.EdLTerrain.saveVisit(updated); render(); bindEdlSignatureCanvases(); }
      catch (error) { toast(error.message || "Situation de signature non enregistrée."); }
    },
    async finalizeEdl() {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      if (!$("#edl-consent")?.checked) return toast("Cochez la confirmation de lecture avant de figer le document.");
      if (!confirm("Figer définitivement cet état des lieux et ses signatures ? Toute correction ultérieure créera une nouvelle version. L’original signé sera conservé.")) return;
      try {
        state.edlCurrent = await window.EdLTerrain.finalize(state.edlCurrent.id, true);
        render();
        bindEdlSignatureCanvases();
        toast("Document figé localement. Synchronisez-le pour l’archiver sur le serveur.");
      } catch (error) { toast(error.message || "Finalisation impossible."); }
    },
    async finalizeAndSyncEdl() {
      if (!state.edlCurrent || state.edlCurrent.locked) return;
      if (!$("#edl-consent")?.checked) return toast("Cochez la confirmation de lecture avant de valider.");
      if (!confirm("Valider les signatures et synchroniser le document ? Le document sera figé ; toute correction créera une nouvelle version.")) return;
      try {
        state.edlCurrent = await window.EdLTerrain.finalize(state.edlCurrent.id, true);
        if (navigator.onLine && sb && state.edlEnabled) {
          const result = await window.EdLTerrain.sync(sb);
          state.edlVisits = await window.EdLTerrain.visits();
          state.edlCurrent = await window.EdLTerrain.visit(state.edlCurrent.id);
          render();
          toast(`${result.completed} dossier(s) synchronisé(s). Le document signé est archivé.`);
          return;
        }
        state.edlVisits = await window.EdLTerrain.visits();
        render();
        toast("Document signé enregistré sur cet appareil ; synchronisation à faire dès le retour en ligne.");
      } catch (error) {
        state.edlVisits = await window.EdLTerrain.visits().catch(() => state.edlVisits);
        render();
        toast(error.message || "Le document reste enregistré sur cet appareil ; vérifiez la synchronisation.");
      }
    },
    createEdlIntervention(roomId, itemId) {
      const room = state.edlCurrent?.rooms.find((entry) => entry.id === roomId);
      const item = room?.items.find((entry) => entry.id === itemId);
      if (!room || !item) return;
      openModal("Préparer une intervention depuis ce constat", `<form class="form-grid" data-action="saveEdlIntervention"><input type="hidden" name="room_id" value="${escapeHtml(roomId)}"><input type="hidden" name="item_id" value="${escapeHtml(itemId)}"><label class="field-full">Titre<input name="titre" required value="${escapeHtml(`${item.name} · ${state.edlCurrent.snapshot.local.code_local}`)}"></label><label class="field-full">Constat / intervention<textarea name="description" required>${escapeHtml(item.observation || `État constaté : ${item.condition || "à préciser"}`)}</textarea></label><label>Priorité<select name="priorite"><option>Normale</option><option>Faible</option><option>Importante</option><option>Urgente</option></select></label><label>Date souhaitée<input type="date" name="date_prevue"></label><label>Entreprise<input name="entreprise"></label><label>Budget estimatif (€)<input type="number" min="0" step="0.01" name="montant_estime" value="0"></label><label class="field-full">Commentaire<textarea name="observations"></textarea></label><div class="notice info field-full">Aucun devis ni courriel ne sera envoyé. L’intervention sera ajoutée au suivi Travaux lors de la synchronisation.</div><div class="form-actions"><button class="secondary" type="button" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Ajouter au suivi</button></div></form>`);
    },
    async saveEdlIntervention(form) {
      if (!form.reportValidity() || !state.edlCurrent || state.edlCurrent.locked) return;
      const values = new FormData(form);
      const room = state.edlCurrent.rooms.find((entry) => entry.id === values.get("room_id"));
      const item = room?.items.find((entry) => entry.id === values.get("item_id"));
      if (!room || !item) return toast("Constat introuvable.");
      const intervention = {
        id: uid(), titre: String(values.get("titre") || "").trim(), description: String(values.get("description") || "").trim(),
        priorite: String(values.get("priorite") || "Normale"), statut: "À examiner", entreprise: String(values.get("entreprise") || "").trim(),
        date_prevue: String(values.get("date_prevue") || "") || null, montant_estime: Number(values.get("montant_estime") || 0),
        observations: String(values.get("observations") || "").trim(), piece: room.name, element: item.name,
        photo_ids: state.edlPhotos.filter((photo) => photo.visit_id === state.edlCurrent.id && photo.element === item.name).map((photo) => photo.id),
        sync_status: "En attente"
      };
      try {
        state.edlCurrent = await window.EdLTerrain.saveVisit({ ...state.edlCurrent, interventions: [...state.edlCurrent.interventions, intervention] });
        closeModal();
        render();
        bindEdlSignatureCanvases();
        toast("Intervention ajoutée au dossier ; elle sera créée dans Travaux à la synchronisation.");
      } catch (error) { toast(error.message || "Ajout de l’intervention impossible."); }
    },
    async syncEdl() {
      if (!navigator.onLine || !sb || !state.edlEnabled) return toast("Connexion au serveur indisponible.");
      try {
        const result = await window.EdLTerrain.sync(sb);
        state.edlVisits = await window.EdLTerrain.visits();
        render();
        toast(`${result.completed} envoyé(s), ${result.imported} récupéré(s), ${result.pending} en attente.`);
      } catch (error) {
        state.edlVisits = await window.EdLTerrain.visits().catch(() => state.edlVisits);
        render();
        toast(error.message || "Synchronisation interrompue ; les données locales sont conservées.");
      }
    },
    async printEdl(id) {
      const printWindow = window.open("", "_blank");
      if (!printWindow) return toast("Autorisez l’ouverture de la fenêtre d’aperçu pour imprimer le PDF.");
      try {
        const visit = await window.EdLTerrain.visit(id);
        if (!visit) throw new Error("Dossier introuvable.");
        visit.snapshot = visit.snapshot || {};
        visit.snapshot.local = visit.snapshot.local || { code_local: "Local à préciser", surface_m2: "À préciser" };
        visit.snapshot.building = visit.snapshot.building || {};
        if (!visit.locked) visit.reference = `BROUILLON - NON SIGNÉ · ${visit.reference}`;
        const photos = await window.EdLTerrain.photos(id);
        const photoUrls = photos.map((photo) => ({ ...photo, url: URL.createObjectURL(photo.blob) }));
        const roomsHtml = visit.rooms.map((room) => `<section><h2>${escapeHtml(room.name)}</h2><table><thead><tr><th>Élément</th><th>État</th><th>Fonctionnement</th><th>Observation</th></tr></thead><tbody>${room.items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.condition || "Non renseigné")}</td><td>${escapeHtml(item.functioning || "Non vérifié")}</td><td>${escapeHtml(item.observation || "")}</td></tr>`).join("")}</tbody></table></section>`).join("");
        const photosHtml = photoUrls.map((photo, index) => `<figure><img src="${photo.url}" alt="Photo ${index + 1}" loading="eager"><figcaption>${index + 1}. ${escapeHtml(photo.element)} · ${escapeHtml(photo.location)} · ${fmtDate(photo.captured_at)}</figcaption></figure>`).join("");
        const signaturesHtml = visit.signatures.map((signature) => `<div><img class="signature" src="${escapeHtml(signature.image_data_url)}" alt="Signature ${escapeHtml(signature.role)}"><p>${escapeHtml(signature.name)} · ${escapeHtml(signature.quality)} · ${fmtDate(signature.signed_at_device)}</p></div>`).join("");
        printWindow.document.open();
        printWindow.document.write(`<!doctype html><html lang="fr"><meta charset="utf-8"><title>${escapeHtml(visit.reference)}</title><style>@page{size:A4;margin:16mm}body{font:12pt Arial;color:#243447}header{border-bottom:2px solid #17395d;padding-bottom:12px;margin-bottom:18px}h1{color:#17395d;font-size:23pt}h2{font-size:15pt;color:#17395d;break-after:avoid}table{width:100%;border-collapse:collapse;font-size:10pt}th,td{border:1px solid #c9d4df;padding:6px;vertical-align:top}th{background:#edf5fb}.photos{display:grid;grid-template-columns:1fr 1fr;gap:12px}.photos figure{margin:0;break-inside:avoid}.photos img{width:100%;height:105mm;object-fit:contain}.photos figcaption{font-size:9pt}.signature{width:75mm;height:30mm;object-fit:contain;border-bottom:1px solid #333}.signatures{display:flex;gap:25mm;break-inside:avoid}.no-print{position:sticky;top:0;background:#fff;padding:10px}@media print{.no-print{display:none}}</style><div class="no-print"><button onclick="print()">Imprimer / Enregistrer en PDF</button><span> · Vérifiez le document et les annexes avant impression.</span></div><header><strong>SCI RUVELON</strong><h1>État des lieux ${escapeHtml(visit.type.toLowerCase())}</h1><p>${escapeHtml(visit.reference)} · ${fmtDate(visit.date)}</p><p>${escapeHtml(visit.snapshot.local.code_local)} · ${escapeHtml(visit.snapshot.building.adresse || "")}</p><p>Preneur : ${escapeHtml(visit.snapshot.tenant?.nom_complet || "À préciser")}</p><p>Surface : ${escapeHtml(visit.snapshot.local.surface_m2 || "À préciser")} m² · Bail : ${escapeHtml(visit.snapshot.bail?.type_bail || "Non rattaché")}</p></header>${roomsHtml}<section><h2>Clés</h2><table><tr><th>Type</th><th>Remises</th><th>Restituées</th><th>Manquantes</th></tr>${visit.keys.map((key) => `<tr><td>${escapeHtml(key.name)}</td><td>${Number(key.given) || 0}</td><td>${Number(key.returned) || 0}</td><td>${Math.max(0, Number(key.given || 0) - Number(key.returned || 0))}</td></tr>`).join("")}</table></section><section><h2>Compteurs</h2><table><tr><th>Type</th><th>Référence</th><th>Index</th><th>Unité</th><th>Partagé</th><th>Observation</th></tr>${visit.meters.map((meter) => `<tr><td>${escapeHtml(meter.type)}</td><td>${escapeHtml(meter.reference)}</td><td>${escapeHtml(meter.index)}</td><td>${escapeHtml(meter.unit)}</td><td>${meter.shared ? "Oui" : "Non"}</td><td>${escapeHtml(meter.observation)}</td></tr>`).join("")}</table></section><section><h2>Observations et réserves</h2><p>${escapeHtml(visit.general_observations || "Aucune observation")}</p><p><b>Réserves :</b> ${escapeHtml(visit.reservations || "Aucune")}</p><p><b>Travaux convenus :</b> ${escapeHtml(visit.agreements || "Aucun")}</p></section><section><h2>Signatures</h2><div class="signatures">${signaturesHtml || "Aucune signature enregistrée."}</div><p>Signature dessinée sur écran ; non qualifiée par un prestataire de signature électronique.</p></section><section><h2>Annexes photographiques (${photoUrls.length})</h2><div class="photos">${photosHtml}</div></section><script>window.onload=()=>setTimeout(()=>window.focus(),200);</script></html>`);
        printWindow.document.close();
        printWindow.onafterprint = () => photoUrls.forEach((photo) => URL.revokeObjectURL(photo.url));
      } catch (error) {
        printWindow.close();
        toast(error.message || "Aperçu impossible.");
      }
    },
    async exportEdlBundle(id) {
      try {
        const bundle = await window.EdLTerrain.exportBundle(id);
        const blob = await window.EdLTerrain.createArchive(bundle);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${bundle.manifest.visit.reference}_SECOURS.zip`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (error) { toast(error.message || "Export de secours impossible."); }
    },
    go(route) {
      if (state.profile?.role === "tenant" && route !== "espace-locataire") {
        toast("Cet espace est réservé à votre dossier locataire.");
        return;
      }
      if (route === "utilisateurs" && !canManageUsers()) {
        toast("Gestion des utilisateurs réservée à Michel Bidal.");
        return;
      }
      if (route === "etats-lieux") {
        if (!state.isAdmin || !state.user?.id || !sb) return toast("Les états des lieux sont réservés au compte administrateur connecté.");
        state.route = route;
        state.edlCurrent = null;
        state.edlLoading = true;
        render();
        (async () => {
          try {
            if (!state.edlEnabled) {
              state.edlEnabled = await window.EdLTerrain.setEnabled(true, true);
              updateUserChrome();
            }
            state.edlVisits = await window.EdLTerrain.visits();
            if (navigator.onLine) {
              const pulled = await window.EdLTerrain.pullFromCloud(sb);
              state.edlVisits = await window.EdLTerrain.visits();
              if (pulled.imported) toast(`${pulled.imported} dossier(s) récupéré(s) depuis le cloud.`);
            }
          } catch (error) { toast(error.message || "Chargement local ou cloud impossible."); }
          finally { state.edlLoading = false; if (state.route === route) render(); }
        })();
        return;
      }
      state.route = route;
      state.localDetailId = "";
      state.tenantDetailId = state.profile?.role === "tenant" ? state.profile.locataire_id : "";
      if (route === "utilisateurs") {
        state.usersLoading = true;
        render();
        return loadUsers();
      }
      if (route === "comptes-rendus") { state.reportId = ""; return loadReportRecords(); }
      if (route === "notes") {
        state.contributionsLoading = true;
        render();
        return loadContributions().finally(()=>{ state.contributionsLoading = false; if (state.route==="notes") render(); });
      }
      if (route === "synthese-annuelle") {
        state.annualSummaryLoading = true;
        render();
        return Promise.all([loadAnnualRecords("energie"),loadAnnualRecords("entretien"),loadPropertyTaxes()])
          .finally(()=>{ state.annualSummaryLoading = false; if(state.route===route) render(); });
      }
      if (route === "energie" || route === "entretien") return loadAnnualRecords(route);
      if (route === "taxes-foncieres") return loadPropertyTaxes();
      render();
    },
    viewLocal(id) {
      if (!state.data.locaux.some(local => local.id === id)) return;
      state.route = "locaux";
      state.localDetailId = id;
      state.localDetailTab = "informations";
      render();
    },
    viewTenant(id) {
      if (!state.data.locataires.some(tenant => tenant.id === id)) return;
      state.route = "locataires";
      state.tenantDetailId = id;
      state.tenantRelatedLoading = true;
      state.tenantRelatedError = "";
      render();
      Promise.all([dbList("documents"), dbDocumentMetadata([PROPERTY_TAX_CATEGORY])])
        .then(([documents,taxes]) => {
          state.tenantDocuments = documents;
          state.tenantTaxes = taxes;
        })
        .catch(error => { state.tenantRelatedError = "Impossible de charger les documents ou taxes : " + (error.message || error); })
        .finally(() => {
          state.tenantRelatedLoading = false;
          if (state.route === "locataires" && state.tenantDetailId === id) render();
        });
    },
    backToLocataires() {
      state.tenantDetailId = "";
      state.tenantRelatedError = "";
      render();
    },
    setTenantDetailYear(year) {
      state.tenantDetailYear = String(year);
      render();
    },
    backToLocaux() {
      state.localDetailId = "";
      state.localDetailTab = "informations";
      render();
    },
    setLocalDetailTab(tab) {
      state.localDetailTab = tab === "previsionnel" ? tab : "informations";
      render();
    },
    setLocalForecastYear(year) {
      state.localForecastYear = String(year);
      render();
    },
    setAnnualYear(kind,year) {
      if (!state.annualLedgers[kind]) return;
      state.annualLedgers[kind].year = String(year);
      render();
    },
    openEnergyExpense(id) {
      if (!ensureAdminAction()) return;
      const row = (state.annualLedgers.energie.entries || []).find(item=>item.id===id);
      const d = row ? reportDetails(row) : {};
      const fields = [
        {type:"number",name:"annee",label:"Année",value:d.annee || state.annualLedgers.energie.year,min:"2000",max:"2100",step:"1",required:true},
        {type:"date",name:"date",label:"Date de la dépense",value:d.date || today(),required:true},
        {name:"libelle",label:"Poste / objet",value:d.libelle || "",required:true},
        {name:"fournisseur",label:"Fournisseur",value:d.fournisseur || ""},
        {type:"number",name:"montant_ttc",label:"Montant TTC (€)",value:d.montant_ttc ?? "",min:"0",step:"0.01",required:true},
        {type:"textarea",name:"observations",label:"Observations",value:d.observations || ""}
      ];
      openModal(id ? "Modifier une dépense énergie" : "Ajouter une dépense énergie",formHtml(fields,"documents","saveEnergyExpense"));
      const form = $("#edit-form");
      form.dataset.entryId = row?.id || "";
    },
    async saveEnergyExpense(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const data = new FormData(form);
        const annee = Number(data.get("annee"));
        const montant = Number(data.get("montant_ttc"));
        if (!Number.isInteger(annee) || annee < 2000 || annee > 2100) throw new Error("Année invalide.");
        if (!Number.isFinite(montant) || montant < 0) throw new Error("Montant TTC invalide.");
        const libelle = String(data.get("libelle") || "").trim();
        if (!libelle) throw new Error("Indiquez le poste ou l’objet de la dépense.");
        const details = {type:"depense_energie_ligne",annee,date:data.get("date"),libelle,fournisseur:String(data.get("fournisseur")||"").trim(),montant_ttc:money(montant),observations:String(data.get("observations")||"").trim()};
        const id = form.dataset.entryId;
        await dbSave("documents",{...(id?{id}:{}),nom_fichier:libelle,categorie:ENERGY_ENTRY_CATEGORY,url:"",observations:JSON.stringify(details)});
        state.annualLedgers.energie.year = String(annee);
        closeModal();
        await loadAnnualRecords("energie");
        toast("Dépense énergie enregistrée");
      } catch(error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    async deleteEnergyExpense(id) {
      if (!ensureAdminAction()) return;
      const row = (state.annualLedgers.energie.entries || []).find(item=>item.id===id);
      if (!row || !await dbDelete("documents",id,"Supprimer cette dépense énergie ?")) return;
      await loadAnnualRecords("energie");
      toast("Dépense supprimée");
    },
    setPropertyTaxYear(year) {
      state.propertyTaxYear = String(year);
      render();
    },
    openPropertyTax(id) {
      if (!ensureAdminAction()) return;
      const row = state.propertyTaxBills.find(item=>item.id===id);
      const d = row ? propertyTaxDetails(row) : {};
      const year = d.annee || state.propertyTaxYear || String(new Date().getFullYear());
      const fields = [
        {type:"number",name:"annee",label:"Année fiscale",value:year,min:"2000",max:"2100",step:"1",required:true},
        {type:"date",name:"date_facturation",label:"Date de l’avis de taxe foncière",value:d.date_facturation||today(),required:true},
        {type:"number",name:"montant_total",label:"Montant total dû par la SCI (€)",value:d.montant_total??"",min:"0",step:"0.01",required:true},
        {type:"number",name:"tva_taux",label:"TVA sur refacturation (%)",value:d.tva_taux??20,min:"0",step:"0.01",required:true},
        {type:"number",name:"surface_reference",label:"Surface totale de référence (m²)",value:d.surface_reference??"",min:"0",step:"0.01"},
        {type:"checkbox",name:"acquittee_sci",label:"Avis de taxe acquitté par la SCI",value:d.acquittee_sci===true},
        {type:"textarea",name:"observations",label:"Observations",value:d.observations||""}
      ];
      openModal(id?"Modifier l’avis de taxe foncière":"Ajouter l’avis de taxe foncière",formHtml(fields,"documents","savePropertyTax"));
      const form=$("#edit-form");
      form.dataset.billId=row?.id||"";
    },
    async savePropertyTax(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit=form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled=true;
      try {
        const data=new FormData(form);
        const year=Number(data.get("annee"));
        const total=Number(data.get("montant_total"));
        const tva=Number(data.get("tva_taux"));
        const surface=data.get("surface_reference")===""?null:Number(data.get("surface_reference"));
        if(!Number.isInteger(year)||year<2000||year>2100) throw new Error("Année fiscale invalide.");
        if(!Number.isFinite(total)||total<=0) throw new Error("Saisissez le montant total de l’avis SCI.");
        if(!Number.isFinite(tva)||tva<0||tva>100) throw new Error("Taux de TVA invalide.");
        if(surface!==null&&(!Number.isFinite(surface)||surface<=0)) throw new Error("Surface de référence invalide.");
        const existing=state.propertyTaxBills.find(row=>Number(propertyTaxDetails(row).annee)===year);
        if(existing&&!form.dataset.billId) throw new Error("Un avis SCI existe déjà pour cette année. Modifiez-le.");
        if(form.dataset.billId&&(!existing||existing.id!==form.dataset.billId)) throw new Error("L’avis a changé. Rouvrez sa fiche avant d’enregistrer.");
        const observations={annee:year,date_facturation:data.get("date_facturation"),montant_total:money(total),tva_taux:tva,surface_reference:surface,acquittee_sci:form.elements.acquittee_sci.checked,observations:String(data.get("observations")||"").trim()};
        await dbSave("documents",{...(form.dataset.billId?{id:form.dataset.billId}:{}),nom_fichier:"Avis taxe fonciere SCI "+year,categorie:PROPERTY_TAX_BILL_CATEGORY,url:"",observations:JSON.stringify(observations)});
        state.propertyTaxYear=String(year);
        closeModal();
        await loadPropertyTaxes();
        toast("Avis de taxe foncière SCI enregistré");
      } catch(error) { toast(error.message||"Enregistrement impossible."); }
      finally { submit.disabled=false; }
    },
    openTaxAllocation(id) {
      if(!ensureAdminAction()) return;
      const year=Number(state.propertyTaxYear);
      const bill=state.propertyTaxBills.find(row=>Number(propertyTaxDetails(row).annee)===year);
      if(!bill) return toast("Enregistrez d’abord l’avis annuel payé par la SCI.");
      const row=state.propertyTaxes.find(item=>item.id===id);
      const d=row?propertyTaxDetails(row):{};
      const startDefault=year+"-01-01";
      const endDefault=year+"-12-31";
      const tenantOptions=[{value:"",label:"Choisir un preneur"},...state.data.locataires.map(tenant=>({value:tenant.id,label:localLabel("locataires",tenant.id)}))];
      const statuses=["À facturer","Facture transmise","À programmer","En attente du choix","À vérifier","Payé"];
      const fields=[
        {type:"number",name:"annee",label:"Année fiscale",value:year,min:"2000",max:"2100",step:"1",readonly:true},
        {type:"select",name:"locataire_id",label:"Preneur",value:row?.locataire_id||"",options:tenantOptions},
        {type:"select",name:"local_id",label:"Local",value:row?.local_id||"",options:options("locaux","Choisir")},
        {type:"date",name:"periode_debut",label:"Début de la période",value:d.periode_debut||startDefault,required:true},
        {type:"date",name:"periode_fin",label:"Fin de la période",value:d.periode_fin||endDefault,required:true},
        {type:"number",name:"jours",label:"Nombre de jours (calculé)",value:d.jours??"",readonly:true},
        {type:"select",name:"methode",label:"Méthode de calcul",value:d.methode||"manuel",options:[{value:"manuel",label:"Montant HT selon le bail (saisie)"},{value:"surface",label:"Quote-part de surface, prorata temporis"},{value:"pourcentage",label:"Pourcentage contractuel, prorata temporis"},{value:"reference",label:"Montant de référence indexé, prorata temporis"}]},
        {type:"number",name:"surface_m2",label:"Surface concernée (m²)",value:d.surface_m2??"",min:"0",step:"0.01"},
        {type:"number",name:"taux_contractuel",label:"Part contractuelle (%)",value:d.taux_contractuel??"",min:"0",max:"100",step:"0.01"},
        {type:"number",name:"coefficient",label:"Coefficient récupérable (%)",value:d.coefficient??100,min:"0",max:"100",step:"0.01"},
        {type:"number",name:"montant_reference",label:"Montant HT de référence (€)",value:d.montant_reference??"",min:"0",step:"0.01"},
        {type:"number",name:"taxe_reference",label:"Taxe totale de référence (€)",value:d.taxe_reference??"",min:"0",step:"0.01"},
        {type:"number",name:"montant_ht",label:"Montant refacturable HT (€)",value:d.montant_ht??d.montant??"",min:"0",step:"0.01",required:true},
        {type:"number",name:"tva_taux",label:"TVA (%)",value:d.tva_taux??propertyTaxDetails(bill).tva_taux??20,min:"0",step:"0.01",readonly:true},
        {type:"number",name:"montant_tva",label:"TVA calculée (€)",value:d.montant_tva??d.tva??"",min:"0",step:"0.01",readonly:true},
        {type:"number",name:"montant_ttc",label:"Total refacturé TTC (€)",value:d.montant_ttc??"",min:"0",step:"0.01",readonly:true},
        {type:"date",name:"echeance",label:"Échéance de paiement",value:d.echeance||""},
        {type:"select",name:"statut",label:"Suivi",value:d.statut||((d.acquittee||d.payee_preneur)?"Payé":d.transmise?"Facture transmise":"À facturer"),options:statuses.map(value=>({value,label:value}))},
        {type:"textarea",name:"base_contractuelle",label:"Base contractuelle (clause et règle appliquée)",value:d.base_contractuelle||"",required:true},
        {type:"textarea",name:"observations",label:"Observations",value:d.observations||""}
      ];
      openModal(id?"Modifier la refacturation":"Ajouter une refacturation",formHtml(fields,"documents","saveTaxAllocation"));
      const form=$("#edit-form");
      form.dataset.allocationId=row?.id||"";
      form.dataset.billId=bill.id;
      form.dataset.year=String(year);
      const localHint=document.createElement("small");
      localHint.id="property-tax-local-hint";
      form.elements.local_id.closest("label").append(localHint);
      form.elements.locataire_id.addEventListener("change",()=>this.propertyTaxTenantChanged(form));
      this.propertyTaxTenantChanged(form,row?.local_id||"");
      ["periode_debut","periode_fin","methode","surface_m2","taux_contractuel","coefficient","montant_reference","taxe_reference","montant_ht"].forEach(name=>{
        form.elements[name].addEventListener("input",()=>this.recalculateTaxAllocation(form));
        form.elements[name].addEventListener("change",()=>this.recalculateTaxAllocation(form));
      });
      this.recalculateTaxAllocation(form);
    },
    recalculateTaxAllocation(form) {
      const start=String(form.elements.periode_debut.value||"");
      const end=String(form.elements.periode_fin.value||"");
      let days=0;
      if(start&&end&&end>=start) days=Math.floor((Date.parse(end+"T00:00:00Z")-Date.parse(start+"T00:00:00Z"))/86400000)+1;
      form.elements.jours.value=days||"";
      const method=form.elements.methode.value;
      const bill=state.propertyTaxBills.find(row=>row.id===form.dataset.billId);
      const bd=bill?propertyTaxDetails(bill):{};
      let ht=Number(form.elements.montant_ht.value)||0;
      const taxTotal=Number(bd.montant_total)||0;
      if(method==="surface") {
        const area=Number(form.elements.surface_m2.value)||0;
        const totalArea=Number(bd.surface_reference)||0;
        ht=totalArea?taxTotal*area/totalArea*(days/365):0;
        form.elements.montant_ht.value=ht?round2(ht).toFixed(2):"";
      } else if(method==="pourcentage") {
        const share=(Number(form.elements.taux_contractuel.value)||0)/100;
        const coefficient=(Number(form.elements.coefficient.value)||0)/100;
        ht=taxTotal*share*coefficient*(days/365);
        form.elements.montant_ht.value=ht?round2(ht).toFixed(2):"";
      } else if(method==="reference") {
        const reference=Number(form.elements.montant_reference.value)||0;
        const referenceTax=Number(form.elements.taxe_reference.value)||0;
        ht=referenceTax?reference*taxTotal/referenceTax*(days/365):0;
        form.elements.montant_ht.value=ht?round2(ht).toFixed(2):"";
      } else {
        form.elements.montant_ht.readOnly=false;
        form.elements.surface_m2.closest("label").hidden=true;
        form.elements.taux_contractuel.closest("label").hidden=true;
        form.elements.coefficient.closest("label").hidden=true;
        form.elements.montant_reference.closest("label").hidden=true;
        form.elements.taxe_reference.closest("label").hidden=true;
        const rate=Number(form.elements.tva_taux.value)||0;
        const vat=round2(ht*rate/100);
        form.elements.montant_tva.value=vat.toFixed(2);
        form.elements.montant_ttc.value=round2(ht+vat).toFixed(2);
        return;
      }
      form.elements.montant_ht.readOnly=true;
      form.elements.surface_m2.closest("label").hidden=method!=="surface";
      form.elements.taux_contractuel.closest("label").hidden=method!=="pourcentage";
      form.elements.coefficient.closest("label").hidden=method!=="pourcentage";
      form.elements.montant_reference.closest("label").hidden=method!=="reference";
      form.elements.taxe_reference.closest("label").hidden=method!=="reference";
      const rate=Number(form.elements.tva_taux.value)||0;
      const vat=round2(ht*rate/100);
      form.elements.montant_tva.value=vat.toFixed(2);
      form.elements.montant_ttc.value=round2(ht+vat).toFixed(2);
    },
    propertyTaxTenantChanged(form,preferredLocal) {
      const tenantId = form.elements.locataire_id.value;
      const year = Number(form.elements.annee.value);
      const select = form.elements.local_id;
      const hint = form.querySelector("#property-tax-local-hint");
      let ids = tenantId ? propertyTaxLocalIds(tenantId,year) : [];
      const savedLocal = preferredLocal || select.value;
      if (savedLocal && !ids.includes(savedLocal) && state.data.locaux.some(local=>local.id===savedLocal)) ids.push(savedLocal);
      if (!ids.length) ids = state.data.locaux.map(local=>local.id);
      select.innerHTML = '<option value="">Choisir un local</option>'+ids.map(localId=>'<option value="'+escapeHtml(localId)+'">'+escapeHtml(localLabel("locaux",localId))+'</option>').join("");
      const nextLocal = ids.includes(savedLocal) ? savedLocal : ids[0];
      select.value = nextLocal || "";
      if (!tenantId) hint.textContent = "Choisissez un preneur : le local lié au bail sera renseigné automatiquement.";
      else if (ids.length === 1) hint.textContent = "Local repris automatiquement depuis le bail du preneur.";
      else if (propertyTaxLocalIds(tenantId,year).length > 1) hint.textContent = "Plusieurs locaux correspondent aux baux de cette année : vérifiez le local sélectionné.";
      else hint.textContent = "Aucun local trouvé dans les baux de cette année : choisissez le local concerné.";
    },
    async saveTaxAllocation(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const data = new FormData(form);
        this.recalculateTaxAllocation(form);
        const year = Number(data.get("annee"));
        const ht = Number(form.elements.montant_ht.value);
        const tenantId = String(data.get("locataire_id")||"");
        const localId = String(data.get("local_id")||"");
        const basis = String(data.get("base_contractuelle")||"").trim();
        if (!Number.isInteger(year) || year<2000 || year>2100) throw new Error("Année invalide.");
        if (!Number.isFinite(ht) || ht<=0) throw new Error("Montant HT refacturable invalide.");
        if (!tenantId || !localId) throw new Error("Choisissez un preneur et son local.");
        if (!basis) throw new Error("Indiquez la base contractuelle de refacturation.");
        const bill=state.propertyTaxBills.find(row=>row.id===form.dataset.billId);
        if(!bill) throw new Error("L’avis annuel de la SCI est introuvable.");
        const billTotal=Number(propertyTaxDetails(bill).montant_total)||0;
        const currentId=form.dataset.allocationId;
        const priorHt=state.propertyTaxes.filter(row=>row.id!==currentId&&Number(propertyTaxDetails(row).annee)===year).reduce((sum,row)=>sum+(Number(propertyTaxDetails(row).montant_ht??propertyTaxDetails(row).montant)||0),0);
        if(round2(priorHt+ht)>round2(billTotal)) throw new Error("Le total HT refacturé dépasserait le montant de taxe supporté par la SCI.");
        const rate=Number(form.elements.tva_taux.value)||0;
        const vat=round2(ht*rate/100);
        const gross=round2(ht+vat);
        const days=Number(form.elements.jours.value)||0;
        if(!days) throw new Error("Vérifiez la période de refacturation.");
        const details = {
          annee:year,taxe_id:bill.id,periode_debut:data.get("periode_debut"),periode_fin:data.get("periode_fin"),jours:days,
          methode:data.get("methode"),surface_m2:data.get("surface_m2")?Number(data.get("surface_m2")):null,
          taux_contractuel:data.get("taux_contractuel")?Number(data.get("taux_contractuel")):null,
          coefficient:data.get("coefficient")?Number(data.get("coefficient")):null,
          montant_reference:data.get("montant_reference")?Number(data.get("montant_reference")):null,
          taxe_reference:data.get("taxe_reference")?Number(data.get("taxe_reference")):null,
          base_contractuelle:basis,montant_ht:money(ht),tva_taux:rate,montant_tva:vat,montant_ttc:gross,
          echeance:data.get("echeance")||null,statut:data.get("statut")||"À facturer",observations:String(data.get("observations")||"").trim()
        };
        details.transmise=details.statut==="Facture transmise"||details.statut==="Payé";
        details.payee_preneur=details.statut==="Payé";
        const tenant = tenantById(tenantId);
        const local = state.data.locaux.find(item=>item.id===localId);
        const record = { ...(currentId?{id:currentId}:{}), nom_fichier:"Refacturation taxe fonciere "+year+" "+localLabel("locataires",tenantId), categorie:PROPERTY_TAX_CATEGORY, url:"", locataire_id:tenantId, local_id:localId, observations:JSON.stringify(details) };
        if (!tenant || !local) throw new Error("Preneur ou local introuvable. Actualisez la page puis réessayez.");
        await dbSave("documents",record);
        state.propertyTaxYear = String(year);
        closeModal();
        await loadPropertyTaxes();
        toast("Refacturation enregistrée");
      } catch(error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    async deleteTaxAllocation(id) {
      if (!ensureAdminAction()) return;
      const row = state.propertyTaxes.find(item=>item.id===id);
      if (!row || !await dbDelete("documents",id,"Supprimer cette ligne de refacturation ?")) return;
      await loadPropertyTaxes();
      toast("Refacturation supprimée");
    },
    openAnnualForm(kind,year,postKey) {
      if (!ensureAdminAction() || !state.annualLedgers[kind]) return;
      const config = annualLedgerConfig(kind);
      const records = annualByYear(kind);
      const existing = records.get(year);
      const posts = postKey ? config.posts.filter(([key]) => key === postKey) : config.posts;
      if (postKey && (!existing || !posts.length)) return;
      const next = records.size ? Math.max(...records.keys())+1 : Number(currentMonth().slice(0,4));
      const fields = [{type:"number",name:"annee",label:"Année",value:existing ? year : Math.min(next,2100),min:2000,max:2100,step:"1",required:true,readonly:Boolean(existing)}];
      for (const [key,label] of posts) {
        for (const [field,period] of [["prevision","Prévision"],["reel","Réel"]]) {
          const name = key+"_"+field;
          const post = existing?.posts[key];
          fields.push({type:"number",name,label:`${label} · ${period} (${config.unit})`,value:post?.[field] ?? "",step:"0.01",min:"0",
            oninput:kind==="entretien" ? `App.syncAnnualVat(this,'${name}_ttc',false)` : ""});
          if (kind==="entretien") fields.push({type:"number",name:name+"_ttc",label:`${label} · ${period} (€ TTC)`,
            value:maintenanceTtc(post?.[field],post?.[field+"_ttc"]) ?? "",step:"0.01",min:"0",oninput:`App.syncAnnualVat(this,'${name}',true)`});
        }
      }
      const title = postKey ? `${posts[0][1]} · ${year}` : existing ? `${config.title} ${year}` : "Ajouter une année";
      openModal(kind==="entretien" ? title+" · TVA 20 %" : title,formHtml(fields,"documents","saveAnnual"));
      const form = $("#edit-form");
      form.dataset.annualKind = kind;
      form.dataset.annualYear = existing ? String(year) : "";
      form.dataset.annualId = existing?.id || "";
      form.dataset.annualPost = postKey || "";
      if (postKey) form.elements[postKey+(kind==="entretien"?"_reel_ttc":"_reel")].focus();
    },
    syncAnnualVat(input,target,gross) {
      const other = input.form.elements[target];
      const cents = Math.round(input.valueAsNumber*100);
      other.value = Number.isFinite(cents) && cents >= 0 ? (Math.round(gross?cents*5/6:cents*6/5)/100).toFixed(2) : "";
    },
    async saveAnnual(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const kind = form.dataset.annualKind;
        const ledger = state.annualLedgers[kind];
        if (!ledger) throw new Error("Rubrique introuvable.");
        const config = annualLedgerConfig(kind);
        const data = new FormData(form);
        const annee = Number(data.get("annee"));
        if (!Number.isInteger(annee) || annee < 2000 || annee > 2100) throw new Error("Année invalide.");
        const current = annualByYear(kind,await dbDocumentMetadata([config.category])).get(annee);
        if (current && !form.dataset.annualYear) throw new Error("Cette année existe déjà. Ouvrez sa fiche pour la modifier.");
        if (form.dataset.annualYear && (String(annee)!==form.dataset.annualYear || !current || (current.id || "")!==form.dataset.annualId)) {
          throw new Error("Cette année a changé. Rouvrez la fiche avant d’enregistrer.");
        }
        const value = name => data.get(name) === "" ? null : money(data.get(name));
        const postKey = form.dataset.annualPost;
        const posts = postKey ? config.posts.filter(([key]) => key === postKey) : config.posts;
        if (!posts.length || (postKey && !current)) throw new Error("Poste introuvable.");
        const postes = {...current?.savedPosts};
        for (const [key] of posts) {
          postes[key] = {prevision:value(key+"_prevision"),reel:value(key+"_reel")};
          if (kind==="entretien") {
            postes[key].prevision_ttc = value(key+"_prevision_ttc");
            postes[key].reel_ttc = value(key+"_reel_ttc");
          }
        }
        await dbSave("documents",{...(current?.id ? {id:current.id} : {}),nom_fichier:`${config.title} ${annee}`,categorie:config.category,url:"",observations:JSON.stringify({annee,postes})});
        ledger.year = String(annee);
        closeModal();
        await loadAnnualRecords(kind);
        toast("Dépenses enregistrées");
      } catch (error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    viewReport(id) { state.reportId = id; render(); },
    openReportForm() {
      if (!ensureAdminAction()) return;
      openModal("Ajouter un compte rendu", `<form data-action="saveReport" class="form-grid">
        <label class="field-full">Titre<input name="title" required maxlength="160"></label>
        <label>Date de réunion<input type="date" name="date" value="${today()}" required></label>
        <label>Document PDF<input type="file" name="pdf" accept=".pdf,application/pdf" required></label>
        <div class="form-actions"><button type="button" class="secondary" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Enregistrer</button></div>
      </form>`);
    },
    openContribution(id, editId) {
      const row = editId ? state.contributions.find(n => n.id === editId && !n.report_id) : null;
      if (editId && !canManageContribution(row)) return toast("Vous ne pouvez modifier que vos propres notes.");
      if (!editId && (!canContribute() || (id && !findReport(id)))) return;
      openModal(editId ? "Modifier la note" : id ? "Ajouter une annotation" : "Déposer une note", `<form data-action="saveContribution" class="form-grid">
        <input type="hidden" name="id" value="${escapeHtml(row?.id || "")}">
        <input type="hidden" name="report_id" value="${escapeHtml(id || "")}">
        ${id?"":`<label class="field-full">Titre<input name="title" required maxlength="160" value="${escapeHtml(row?.title || "")}"></label>`}
        <label class="field-full">${id?"Annotation":"Note"}<textarea name="body" rows="5" required maxlength="5000">${escapeHtml(row?.body || "")}</textarea></label>
        <div class="form-actions"><button type="button" class="secondary" onclick="App.closeModal()">Annuler</button><button class="primary" type="submit">Enregistrer</button></div>
      </form>`);
    },
    async saveContribution(form) {
      if (!canContribute() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const data = new FormData(form);
        const id = String(data.get("id") || "");
        const report_id = data.get("report_id") || null;
        const title = String(data.get("title") || "").trim();
        const body = String(data.get("body") || "").trim();
        if (!body || body.length>5000 || (report_id ? !findReport(report_id) || title!=="" : !title || title.length>160)) throw new Error("Saisissez une contribution valide.");
        if (id) {
          const existing = state.contributions.find(n => n.id === id && !n.report_id);
          if (!canManageContribution(existing) || report_id) throw new Error("Vous ne pouvez modifier que vos propres notes.");
          if (sb) {
            const {data:updated,error} = await sb.from("contributions").update({title,body}).eq("id",id).select("id").maybeSingle();
            if (error) throw error;
            if (!updated) throw new Error("Modification refusée par les droits de la base.");
          } else {
            localWrite("contributions",localRead("contributions").map(n=>n.id===id?{...n,title,body}:n));
          }
        } else {
          const payload = {report_id,title,body};
          if (sb) {
            const {error} = await sb.from("contributions").insert(payload);
            if (error) throw error;
          } else {
            const rows=localRead("contributions");
            rows.push({...payload,id:uid(),author_email:state.profile.email,created_at:new Date().toISOString()});
            localWrite("contributions",rows);
          }
        }
        closeModal();
        await loadContributions();
        render();
        toast(id ? "Note modifiée" : report_id ? "Annotation enregistrée" : "Note déposée");
      } catch (error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    async deleteContribution(id) {
      const row = state.contributions.find(n => n.id === id && !n.report_id);
      if (!canManageContribution(row)) return toast("Vous ne pouvez supprimer que vos propres notes.");
      if (!confirm("Supprimer définitivement cette note ?")) return;
      try {
        if (sb) {
          const {data:deleted,error} = await sb.from("contributions").delete().eq("id",id).select("id");
          if (error) throw error;
          if (!deleted?.length) throw new Error("Suppression refusée par les droits de la base.");
        } else {
          localWrite("contributions",localRead("contributions").filter(n=>n.id!==id));
        }
        await loadContributions();
        render();
        toast("Note supprimée");
      } catch (error) { toast(error.message || "Suppression impossible."); }
    },
    async saveReport(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const data = new FormData(form);
        const title = String(data.get("title") || "").trim();
        if (!title || title.length > 160) throw new Error("Saisissez un titre valide.");
        const file = data.get("pdf");
        const url = await readReportPdf(file);
        await dbSave("documents", { nom_fichier: file.name, categorie: REPORT_CATEGORY, url, observations: JSON.stringify({title,date:data.get("date")}) });
        closeModal();
        await loadReportRecords();
        toast("Compte rendu enregistré");
      } catch (error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    downloadReport(id, button) {
      if (findReport(id)) return downloadStoredPdf({id,category:REPORT_CATEGORY,maxBytes:REPORT_MAX_BYTES},button);
    },
    downloadLease(id, button) {
      const bail = state.data.baux.find(b => b.id === id);
      if (bail) return downloadStoredPdf({id:leaseDocumentId(bail),category:"bail_pdf",bailId:id,maxBytes:LEASE_MAX_BYTES},button);
    },
    setMonth(v) { state.month = v || currentMonth(); render(); },
    setYear(v) { state.year = String(v || new Date().getFullYear()); render(); },
    filterTravaux(field, value) {
      if (!["travauxYear", "travauxStatus", "travauxSearch", "travauxOrigin", "entretienCategorie"].includes(field)) return;
      state[field] = value;
      render();
    },
    filterEtudes(value) { state.etudeRecherche = value.trim(); render(); },
    installApp() { $("#install-btn").click(); },
    async copyInstallLink() {
      const installUrl = `${location.origin}${location.pathname}`;
      try {
        await navigator.clipboard.writeText(installUrl);
        toast("Lien copie.");
      } catch (error) {
        openModal("Lien de l'application", `<div class="notice info">${escapeHtml(installUrl)}</div>`);
      }
    },
    generateRents,
    recalcBailForm(form) {
      const total = Number(form.elements.total_ttc_charges.value) || 0;
      const charges = Number(form.elements.charges_mensuelles.value) || 0;
      form.elements.charges_mensuelles.setCustomValidity(charges > total ? "Les charges ne peuvent pas depasser le total TTC." : "");
      const ttc = money(total - charges);
      const ht = round2(ttc / 1.2);
      form.elements.loyer_ttc_calcule.value = ttc.toFixed(2);
      form.elements.loyer_ht.value = ht.toFixed(2);
      form.elements.tva.value = 20;
      form.elements.tva_montant_calcule.value = round2(ttc - ht).toFixed(2);
    },
    openPasswordChange() {
      if (!sb) {
        toast("Changement possible uniquement avec la base en ligne.");
        return;
      }
      openModal("Changer le mot de passe", formHtml([
        { type: "password", name: "new_password", label: "Nouveau mot de passe", value: "", min: "8" },
        { type: "password", name: "confirm_password", label: "Confirmer le mot de passe", value: "", min: "8" }
      ], "", "savePassword"));
    },
    loadUsers,
    openUserForm,
    openNewTenantAccess,
    saveUser,
    openUserPassword,
    saveUserPassword,
    sendUserPasswordLink,
    fillLoyerFromBail(bailId, form) {
      const d = loyerFromBail(bailId);
      if (!d || !form) return;
      Object.keys(d).forEach((name) => {
        if (form.elements[name]) form.elements[name].value = d[name] ?? "";
      });
      const bail = state.data.baux.find((x) => x.id === bailId);
      if (form.elements.tva_taux) form.elements.tva_taux.value = bail ? Number(bail.tva || 0) : 0;
      if (form.elements.total_paye) form.elements.total_paye.value = 0;
      if (form.elements.paiement_controle) form.elements.paiement_controle.checked = false;
      this.recalcLoyerForm(form, "bail");
    },
    recalcLoyerForm(form, source) {
      if (!form) return;
      const loyerHt = money(form.elements.loyer_ht ? form.elements.loyer_ht.value : 0);
      const tvaRate = Math.max(0, Number(form.elements.tva_taux ? form.elements.tva_taux.value : 0) || 0);
      let tva = money(form.elements.tva ? form.elements.tva.value : 0);
      let loyerTtc = money(form.elements.loyer_ttc ? form.elements.loyer_ttc.value : 0);
      const charges = money(form.elements.charges_mensuelles ? form.elements.charges_mensuelles.value : 0);

      if (source === "ht" && tvaRate > 0) {
        tva = money(loyerHt * tvaRate / 100);
        if (form.elements.tva) form.elements.tva.value = tva.toFixed(2);
      }

      if (source === "ttc") {
        const divisor = 1 + tvaRate / 100;
        const recalculatedHt = divisor > 0 ? money(loyerTtc / divisor) : loyerTtc;
        tva = money(loyerTtc - recalculatedHt);
        if (form.elements.loyer_ht) form.elements.loyer_ht.value = recalculatedHt.toFixed(2);
        if (form.elements.tva) form.elements.tva.value = tva.toFixed(2);
      }

      if (source === "ht" || source === "tva" || source === "bail") {
        loyerTtc = money(loyerHt + tva);
        if (form.elements.loyer_ttc) form.elements.loyer_ttc.value = loyerTtc.toFixed(2);
      }

      const totalAttendu = money(loyerTtc + charges);
      if (source !== "manualTotal" && form.elements.total_attendu) {
        form.elements.total_attendu.value = totalAttendu.toFixed(2);
      }

      const total = money(form.elements.total_attendu ? form.elements.total_attendu.value : totalAttendu);
      if (source === "paidCheck" && form.elements.paiement_controle && form.elements.paiement_controle.checked && form.elements.total_paye) {
        form.elements.total_paye.value = total.toFixed(2);
      }
      if (form.elements.total_paye && money(form.elements.total_paye.value) > total) {
        form.elements.total_paye.value = total.toFixed(2);
      }
    },
    addRemunerationLine(kind, form) {
      const list = form && form.querySelector(`[data-detail-list="${kind}"]`);
      if (!list) return;
      list.insertAdjacentHTML("beforeend", remunerationLineHtml(kind, {}));
      this.recalcRemunerationForm(form);
    },
    removeRemunerationLine(button) {
      const form = button && button.form;
      const line = button && button.closest("[data-detail-kind]");
      if (line) line.remove();
      if (form) this.recalcRemunerationForm(form);
    },
    recalcRemunerationForm(form) {
      if (!form) return;
      const automatic = form.elements.encaissements_source.value === "pointage";
      const receiptList = form.querySelector('[data-detail-list="encaissements"]');
      if (automatic) {
        const previous = state.data.remuneration_gerant.find(r => r.id === form.elements.id.value) || {};
        const [receipt] = pointedReceipts(form.elements.mois.value, previous);
        receiptList.innerHTML = `<div class="monthly-receipt" data-detail-kind="encaissements"><label>Total loyers HT du mois<input type="number" step="0.01" data-field="loyer_ht" value="${receipt.loyer_ht.toFixed(2)}" readonly></label><label>Total encaissé HT du mois<input type="number" step="0.01" data-field="encaissement_ht" value="${receipt.encaissement_ht.toFixed(2)}" readonly></label><input type="hidden" data-field="observations" value="${escapeHtml(receipt.observations)}"></div><div class="table-sub">${escapeHtml(receipt.observations)}</div>`;
      }
      if (!automatic && !receiptList.querySelector('[data-detail-kind="encaissements"]')) receiptList.innerHTML = remunerationLineHtml("encaissements", {});
      receiptList.querySelectorAll('input').forEach(input => { input.readOnly = automatic; });
      receiptList.querySelectorAll('.detail-remove').forEach(button => { button.hidden = automatic; });
      receiptList.closest('section').querySelector('.detail-section-head button').hidden = automatic;
      const rate = Number(form.elements.bareme_km.value) || 0.636;
      form.querySelectorAll('[data-detail-kind="interventions"]').forEach(line => {
        if (/visit/i.test(line.querySelector('[data-field="activite"]').value)) line.querySelector('[data-field="motif_deplacement"]').value = "visite";
        const visit = isVisit({ activite: line.querySelector('[data-field="activite"]').value, motif_deplacement: line.querySelector('[data-field="motif_deplacement"]').value });
        const checkbox = line.querySelector('[data-field="non_facturable"]');
        if (visit) checkbox.checked = true;
        else if (checkbox.disabled) checkbox.checked = false;
        checkbox.disabled = visit;
        const distance = numberValue(line.querySelector('[data-field="km"]').value);
        line.querySelector('[data-travel="sci"]').textContent = euro(checkbox.checked ? 0 : round2(distance * rate));
        line.querySelector('[data-travel="perso"]').textContent = euro(checkbox.checked ? round2(distance * PERSONAL_VEHICLE_COST_PER_KM) : 0);
      });
      const totals = remunerationDetailTotals(form, true);
      const values = {
        encaissements: euro(totals.encaissementsHt),
        factures_ht: euro(sum(totals.encaissements, "loyer_ht")),
        brute: euro(totals.brute),
        nette: euro(totals.nette),
        heures: totals.heures.toFixed(2),
        frais_km: euro(totals.fraisKm),
        km_total: totals.kmTotal.toFixed(1),
        km_sci: totals.km.toFixed(1),
        km_perso: totals.kmPerso.toFixed(1),
        frais_perso: euro(totals.fraisPerso),
        cout_deplacements: euro(totals.coutDeplacements),
        primes: euro(totals.primeBruteTotale),
        prime_abattement: euro(round2(totals.primeBruteTotale * 0.30)),
        prime_nette: euro(totals.primeNetteTotale),
        autres: euro(totals.autresFrais),
        total: euro(totals.total)
      };
      Object.entries(values).forEach(([name, value]) => {
        const target = form.querySelector(`[data-recap="${name}"]`);
        if (target) target.textContent = value;
      });
    },
    async requestNotifications() {
      if (!("Notification" in window)) return toast("Notifications non disponibles sur ce navigateur.");
      const result = await Notification.requestPermission();
      toast(result === "granted" ? "Notifications activees." : "Notifications refusees.");
      notifyDeadlines();
    },
    async toggleLoyer(id, field) {
      if (!ensureAdminAction()) return;
      const row = state.data.loyers_mensuels.find((r) => r.id === id);
      if (!row) return;
      const value = !row[field];
      const update = { ...row, [field]: value };
      if (field === "facture_meg_faite") update.date_facture_meg = value ? today() : null;
      if (field === "paiement_controle") {
        update.date_paiement_controle = value ? today() : null;
        update.total_paye = value ? update.total_attendu : 0;
      }
      await dbSave("loyers_mensuels", update);
      await refresh("Pointage mis a jour");
    },
    async deleteRow(table, id) {
      if (!await dbDelete(table, id)) return;
      await refresh("Ligne supprimee");
    },
    async deleteTravaux(id) {
      if (!ensureAdminAction()) return;
      const row = state.data.travaux.find(t => t.id === id);
      if (!row) return;
      try {
        const deleted = await dbDelete("travaux", id, `Supprimer les travaux « ${row.titre} » ?\nCette suppression est définitive. Les fichiers associés ne sont pas supprimés.`);
        if (deleted) await refresh("Travaux supprimés");
      } catch (error) { toast(error.message || "Suppression impossible"); }
    },
    openLoyer(id) {
      if (!ensureAdminAction()) return;
      const r = state.data.loyers_mensuels.find((x) => x.id === id) || { mois: monthDate(state.month), total_paye: 0, total_attendu: 0 };
      const bail = state.data.baux.find((x) => x.id === r.bail_id);
      const tvaTaux = bail ? Number(bail.tva || 0) : (Number(r.loyer_ht || 0) ? round2((Number(r.tva || 0) / Number(r.loyer_ht || 0)) * 100) : 0);
      openModal("Loyer / pointage", formHtml([
        { type: "hidden", name: "id", value: r.id || "" },
        { type: "hidden", name: "tva_taux", value: tvaTaux },
        { type: "date", name: "mois", label: "Mois", value: r.mois || monthDate(state.month) },
        { type: "select", name: "origine_pointage", label: "Origine du pointage", value: r.origine_pointage || "logiciel", options: [{ value: "logiciel", label: "Pointé dans le logiciel" }, { value: "excel", label: "Déclaré payé dans l’ancien suivi Excel" }] },
        { type: "select", name: "bail_id", label: "Bail actif", value: r.bail_id, options: bailOptions("Choisir un bail"), onchange: "App.fillLoyerFromBail(this.value, this.form)" },
        { type: "select", name: "local_id", label: "Local", value: r.local_id, options: options("locaux", "Choisir") },
        { type: "select", name: "locataire_id", label: "Locataire", value: r.locataire_id, options: options("locataires", "Choisir") },
        { type: "number", step: "0.01", min: "0", name: "loyer_ht", label: "Loyer HT", value: r.loyer_ht || 0, oninput: "App.recalcLoyerForm(this.form, 'ht')" },
        { type: "number", step: "0.01", min: "0", name: "tva", label: "TVA montant", value: r.tva || 0, oninput: "App.recalcLoyerForm(this.form, 'tva')" },
        { type: "number", step: "0.01", min: "0", name: "loyer_ttc", label: "Loyer TTC", value: r.loyer_ttc || r.loyer_ht || 0, oninput: "App.recalcLoyerForm(this.form, 'ttc')" },
        { type: "number", step: "0.01", min: "0", name: "charges_mensuelles", label: "Charges", value: r.charges_mensuelles || 0, oninput: "App.recalcLoyerForm(this.form, 'total')" },
        { type: "number", step: "0.01", min: "0", name: "total_attendu", label: "Total attendu", value: r.total_attendu || 0, oninput: "App.recalcLoyerForm(this.form, 'manualTotal')" },
        { type: "number", step: "0.01", min: "0", name: "total_paye", label: "Total paye", value: r.total_paye || 0, oninput: "App.recalcLoyerForm(this.form, 'paid')" },
        { type: "checkbox", name: "facture_meg_faite", label: "Facture faite dans MEG", value: r.facture_meg_faite },
        { type: "checkbox", name: "paiement_controle", label: "Paiement controle", value: r.paiement_controle, onchange: "App.recalcLoyerForm(this.form, 'paidCheck')" },
        { type: "textarea", name: "observations", label: "Observations", value: r.observations || "" }
      ], "loyers_mensuels"));
    },
    openLocal(id) {
      if (!ensureAdminAction()) return;
      const r = state.data.locaux.find((x) => x.id === id) || { statut: "Disponible", tva_loyer: 0 };
      openModal("Local", formHtml([
        { type: "hidden", name: "id", value: r.id || "" },
        { name: "code_local", label: "Code local", value: r.code_local || "" },
        { name: "designation", label: "Designation", value: r.designation || "" },
        { name: "niveau", label: "Niveau", value: r.niveau || "" },
        { type: "number", step: "0.01", min: "0", name: "surface_m2", label: "Surface m2", value: r.surface_m2 || 0 },
        { type: "select", name: "statut", label: "Statut", value: r.statut, options: ["Disponible", "Loue", "Reserve", "En travaux", "Partie commune", "Archive"].map((x) => ({ value: x, label: x })) },
        { type: "number", step: "0.01", name: "loyer_ht", label: "Loyer HT", value: r.loyer_ht || 0 },
        { type: "number", step: "0.01", name: "tva_loyer", label: "TVA %", value: r.tva_loyer || 0 },
        { type: "number", step: "0.01", name: "loyer_ttc", label: "Loyer TTC", value: r.loyer_ttc || r.loyer_ht || 0 },
        { type: "number", step: "0.01", name: "charges_mensuelles", label: "Charges mensuelles", value: r.charges_mensuelles || 0 },
        { type: "number", step: "0.01", min: "0", name: "depot_garantie", label: "Depot de garantie", value: r.depot_garantie || 0 },
        { type: "textarea", name: "observations", label: "Observations", value: r.observations || "" }
      ], "locaux"));
    },
    openLocataire(id) {
      if (!ensureAdminAction()) return;
      const r = state.data.locataires.find((x) => x.id === id) || { statut: "Actif" };
      openModal("Locataire", formHtml([
        { type: "hidden", name: "id", value: r.id || "" },
        { name: "nom", label: "Nom", value: r.nom || "" },
        { name: "prenom", label: "Prenom", value: r.prenom || "" },
        { name: "raison_sociale", label: "Raison sociale", value: r.raison_sociale || "" },
        { name: "activite", label: "Activite", value: r.activite || "" },
        { name: "telephone", label: "Telephone", value: r.telephone || "" },
        { name: "email", label: "Email", value: r.email || "" },
        { name: "adresse", label: "Adresse", value: r.adresse || "" },
        { name: "code_postal", label: "Code postal", value: r.code_postal || "" },
        { name: "ville", label: "Ville", value: r.ville || "" },
        { type: "select", name: "statut", label: "Statut", value: r.statut, options: ["Actif", "Ancien", "Prospect"].map((x) => ({ value: x, label: x })) },
        { type: "textarea", name: "observations", label: "Observations", value: r.observations || "" }
      ], "locataires"));
    },
    openBail(id) {
      if (!ensureAdminAction()) return;
      const r = state.data.baux.find((x) => x.id === id) || { statut: "Actif", type_bail: "Commercial", tva: 20 };
      const totalTtc = money(money(Number(r.loyer_ht || 0) * (1 + Number(r.tva || 0) / 100)) + Number(r.charges_mensuelles || 0));
      openModal("Bail", formHtml([
        { type: "hidden", name: "id", value: r.id || "" },
        { type: "select", name: "local_id", label: "Local", value: r.local_id, options: options("locaux", "Choisir") },
        { type: "select", name: "locataire_id", label: "Locataire et telephone", value: r.locataire_id, options: bailTenantOptions("Choisir") },
        { name: "type_bail", label: "Type bail", value: r.type_bail || "" },
        { type: "date", name: "date_debut", label: "Debut", value: r.date_debut || "" },
        { type: "date", name: "date_fin", label: "Fin", value: r.date_fin || "" },
        { type: "date", name: "date_prochaine_revision", label: "Prochaine révision du loyer (alerte 30 jours avant)", value: r.date_prochaine_revision || "" },
        { type: "number", step: "0.01", min: "0", required: true, name: "total_ttc_charges", label: "Total TTC charges comprises", value: totalTtc, oninput: "App.recalcBailForm(this.form)" },
        { type: "number", step: "0.01", min: "0", required: true, name: "charges_mensuelles", label: "Charges TTC", value: r.charges_mensuelles || 0, oninput: "App.recalcBailForm(this.form)" },
        { type: "number", step: "0.01", name: "loyer_ttc_calcule", label: "Loyer TTC hors charges", value: 0, readonly: true },
        { type: "number", step: "0.01", name: "loyer_ht", label: "Loyer HT hors charges", value: 0, readonly: true },
        { type: "number", name: "tva", label: "TVA (%)", value: 20, readonly: true },
        { type: "number", step: "0.01", name: "tva_montant_calcule", label: "TVA sur le loyer", value: 0, readonly: true },
        { type: "select", name: "indice_revision_type", label: "Indice prévu au bail", value: r.indice_revision_type || "", options: [{ value: "", label: "À préciser" }, { value: "ILC", label: "ILC - activités commerciales" }, { value: "ILAT", label: "ILAT - activités tertiaires" }, { value: "ICC", label: "ICC - bail professionnel si prévu" }, { value: "Autre", label: "Autre indice prévu au bail" }], onchange: "App.recalcRevisionLoyerForm(this.form)" },
        { type: "info", text: "Formule : loyer HT actuel × nouvel indice ÷ indice de référence. Rappel estimé sur le loyer et sa TVA, hors charges, depuis la date d’effet jusqu’au mois courant." },
        { type: "number", step: "0.001", min: "0", name: "indice_revision_base", label: "Indice de référence du bail", value: r.indice_revision_base || "", oninput: "App.recalcRevisionLoyerForm(this.form)" },
        { type: "number", step: "0.001", min: "0", name: "indice_revision_nouveau", label: "Nouvel indice à appliquer", value: r.indice_revision_nouveau || "", oninput: "App.recalcRevisionLoyerForm(this.form)" },
        { type: "date", name: "date_effet_revision", label: "Date d’effet / premier mois à régulariser", value: r.date_effet_revision || "", oninput: "App.recalcRevisionLoyerForm(this.form)" },
        { type: "number", step: "0.01", name: "loyer_ht_revise_calcule", label: "Nouveau loyer HT calculé", value: "", readonly: true },
        { type: "number", step: "0.01", name: "regularisation_ttc_calculee", label: "Rappel estimé TTC jusqu’au mois actuel", value: "", readonly: true },
        { type: "action", label: "Appliquer le nouveau loyer au bail", onclick: "App.applyRentRevision(this.form)" },
        { type: "number", step: "0.01", min: "0", name: "depot_garantie", label: "Depot de garantie", value: r.depot_garantie || 0 },
        { type: "checkbox", name: "renouvellement_auto", label: "Renouvellement automatique", value: r.renouvellement_auto },
        { type: "select", name: "statut", label: "Statut", value: r.statut, options: ["Actif", "En preparation", "Renouvele", "Resilie", "Archive"].map((x) => ({ value: x, label: x })) },
        { name: "document_url", label: leaseDocumentId(r) ? "PDF rattaché" : "Lien du bail", value: r.document_url || "", readonly: Boolean(leaseDocumentId(r)) },
        { type: "textarea", name: "observations", label: "Observations", value: r.observations || "" }
      ], "baux"));
      this.recalcBailForm(document.getElementById("edit-form"));
      this.recalcRevisionLoyerForm(document.getElementById("edit-form"));
    },
    recalcRevisionLoyerForm(form) {
      if (!form) return;
      const currentHt = money(form.elements.loyer_ht?.value);
      const base = Number(form.elements.indice_revision_base?.value) || 0;
      const next = Number(form.elements.indice_revision_nouveau?.value) || 0;
      const rate = Math.max(0, Number(form.elements.tva?.value) || 0);
      const revisedHt = base > 0 && next > 0 ? round2(currentHt * next / base) : 0;
      const currentTtc = round2(currentHt * (1 + rate / 100));
      const revisedTtc = round2(revisedHt * (1 + rate / 100));
      const deltaTtc = round2(revisedTtc - currentTtc);
      const effective = String(form.elements.date_effet_revision?.value || "").slice(0, 7);
      const current = currentMonth();
      let months = 0;
      if (effective && effective <= current) {
        const [startYear, startMonth] = effective.split("-").map(Number);
        const [currentYear, currentMonthNumber] = current.split("-").map(Number);
        months = (currentYear - startYear) * 12 + currentMonthNumber - startMonth + 1;
      }
      if (form.elements.loyer_ht_revise_calcule) form.elements.loyer_ht_revise_calcule.value = revisedHt ? revisedHt.toFixed(2) : "";
      if (form.elements.regularisation_ttc_calculee) form.elements.regularisation_ttc_calculee.value = months ? round2(deltaTtc * months).toFixed(2) : "0.00";
    },
    applyRentRevision(form) {
      if (!form) return;
      const base = Number(form.elements.indice_revision_base?.value) || 0;
      const next = Number(form.elements.indice_revision_nouveau?.value) || 0;
      if (!(base > 0 && next > 0)) return toast("Renseignez les deux indices avant le calcul.");
      this.recalcRevisionLoyerForm(form);
      const oldHt = money(form.elements.loyer_ht.value);
      const revisedHt = Number(form.elements.loyer_ht_revise_calcule.value) || 0;
      const charges = Number(form.elements.charges_mensuelles.value) || 0;
      const rate = Number(form.elements.tva.value) || 0;
      const revisedRentTtc = round2(revisedHt * (1 + rate / 100));
      const effective = form.elements.date_effet_revision.value;
      const reminder = Number(form.elements.regularisation_ttc_calculee.value) || 0;
      const record = `Révision ${today()} · ${form.elements.indice_revision_type.value || "Indice"} ${base} → ${next} · Loyer HT ${oldHt.toFixed(2)} → ${revisedHt.toFixed(2)} · Rappel TTC estimé ${reminder.toFixed(2)}${effective ? ` depuis ${effective}` : " sans date d’effet"}.`;
      form.elements.observations.value = [form.elements.observations.value.trim(), record].filter(Boolean).join("\n");
      form.elements.total_ttc_charges.value = round2(revisedRentTtc + charges).toFixed(2);
      form.elements.indice_revision_base.value = next.toFixed(3);
      form.elements.indice_revision_nouveau.value = "";
      form.elements.date_effet_revision.value = "";
      if (form.elements.date_prochaine_revision.value && form.elements.date_prochaine_revision.value <= today()) {
        form.elements.date_prochaine_revision.value = "";
      }
      this.recalcBailForm(form);
      this.recalcRevisionLoyerForm(form);
      toast("Calcul appliqué au formulaire. Vérifiez la prochaine date de révision, puis enregistrez le bail.");
    },
    openWorkReport(id,undo=false) {
      if (!ensureAdminAction()) return;
      const row = state.data.travaux.find(t=>t.id===id);
      if (!row || !canReportWork(row)) return;
      const schedule = workSchedule(row);
      const history = workScheduleHistory(travauxDetails(row));
      const last = activeWorkReports(history).at(-1);
      if (undo && (!last || !sameWorkSchedule(schedule,last.apres))) return;
      const target = undo ? last.avant.annee : schedule.annee+1;
      const fields = [
        {type:"hidden",name:"id",value:id},
        {type:"hidden",name:"undo",value:undo?"1":""},
        {type:"number",name:"annee",label:undo?"Année rétablie":"Nouvelle année",value:target,min:undo?2000:schedule.annee+1,step:"1",required:true,readonly:undo},
        {type:"textarea",name:"motif",label:"Motif (facultatif)",value:""}
      ];
      const info = undo && last.avant.date ? `Date rétablie : ${fmtDate(last.avant.date)}.` : undo ? "" : "La date précise reste à définir.";
      openModal(undo ? "Annuler le dernier report" : "Reporter les travaux",
        `<div class="notice info"><strong>${escapeHtml(row.titre)}</strong><div>Année actuelle : ${schedule.annee}. ${escapeHtml(info)}</div></div>`+formHtml(fields,"travaux","saveWorkReport"));
      const form = $("#edit-form");
      form.dataset.schedule = JSON.stringify(schedule);
      form.dataset.reportCount = String(history.length);
      form.querySelector('[type="submit"]').textContent = undo ? "Confirmer l’annulation" : "Confirmer le report";
    },
    async saveWorkReport(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const data = readForm(form);
        const rows = await dbList("travaux");
        const row = rows.find(t=>t.id===data.id);
        if (!row || !canReportWork(row)) throw new Error("Ce travail ne peut plus être reporté.");
        const detail = travauxDetails(row);
        const history = workScheduleHistory(detail);
        const before = workSchedule(row);
        if (JSON.stringify(before)!==form.dataset.schedule || String(history.length)!==form.dataset.reportCount) {
          throw new Error("La programmation a changé. Rouvrez la fiche.");
        }
        const undo = data.undo==="1";
        const last = activeWorkReports(history).at(-1);
        const year = Number(data.annee);
        if (undo ? !last || !sameWorkSchedule(before,last.apres) : !Number.isInteger(year) || year<=before.annee || year>9999) {
          throw new Error("La nouvelle programmation est invalide.");
        }
        const after = undo ? last.avant : {annee:year,date:null};
        const event = {type:undo?"annulation":"report",date:today(),avant:before,apres:after,motif:data.motif.trim()};
        const saved = await dbSave("travaux",{id:row.id,date_prevue:after.date,observations:JSON.stringify({...detail,version_travaux:1,annee:after.annee,reports:[...history,event]})});
        state.data.travaux = rows.map(t=>t.id===row.id?{...t,...saved}:t);
        if (state.travauxYear === String(before.annee)) state.travauxYear = String(after.annee);
        closeModal();
        render();
        toast(undo ? "Programmation précédente rétablie" : `Travaux reportés à ${after.annee}`);
      } catch (error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    openTravaux(id) {
      if (!ensureAdminAction()) return;
      const r = state.data.travaux.find((x) => x.id === id) || { statut: travauxStatuses[0], priorite: "P4" };
      const d = travauxDetails(r);
      if (d.rubrique === "etude") return this.openEtude(id);
      const rubrique = d.rubrique === "entretien" || (!r.id && state.route === "entretien") ? "entretien" : "travaux";
      openModal(rubrique === "entretien" ? "Entretien" : "Travaux", formHtml([
        { type: "hidden", name: "id", value: r.id || "" },
        { name: "titre", label: "Intitulé", value: r.titre || "", required: true },
        { type: "select", name: "rubrique_travaux", label: "Rubrique", value: rubrique, options: [{value:"travaux",label:"Travaux"},{value:"entretien",label:"Entretien"}], onchange:"App.setTravauxRubrique(this.form)" },
        { type: "select", name: "categorie_entretien", label: "Catégorie d’entretien", value: d.entretien_categorie || state.entretienCategorie || "", options: [{value:"",label:"Choisir une catégorie"},...Object.entries(entretienCategories).map(([value,label])=>({value,label}))], required:true },
        { type: "select", name: "frequence_entretien", label: "Fréquence", value: d.entretien_frequence || "", options: [{value:"",label:"À définir"},...entretienFrequences.map(x=>({value:x,label:x}))] },
        { type: "number", min: "0", step: "0.01", name: "budget_entretien", label: "Budget sans base HT/TTC (€)", value: d.budget_indique ?? "" },
        { type: "checkbox", name: "exclure_budget_entretien", label: "Exclure l’estimation du prévisionnel", value: d.entretien_exclure_budget === true },
        { type: "select", name: "origine_travaux", label: "Origine", value: travauxOrigin(r), options: Object.entries(travauxOrigins).map(([value,label])=>({value,label})) },
        { type: "number", min: "2000", step: "1", name: "annee_cible", label: "Année prévue (facultative)", value: d.annee || "" },
        { name: "localisation_travaux", label: "Lieu / sous-zone", value: d.localisation || "" },
        { type: "select", name: "local_id", label: "Local", value: r.local_id, options: options("locaux", "General") },
        { type: "select", name: "priorite", label: "Priorité", value: r.priorite, options: [...new Set(["P1","P2","P3","P4","P5","P6",r.priorite])].filter(Boolean).map((x) => ({ value: x, label: ({P1:"P1 - Sécurité",P2:"P2 - Urgent",P3:"P3 - Important",P4:"P4 - Programmé",P5:"P5 - Pluriannuel",P6:"P6 - Long terme"})[x] || x })) },
        { type: "select", name: "statut", label: "Avancement", value: r.statut, options: [...new Set([...travauxStatuses, r.statut])].filter(Boolean).map((x) => ({ value: x, label: x })) },
        { name: "entreprise", label: "Entreprise / prestataire", value: r.entreprise || "" },
        { type: "number", min: "0", step: "0.01", name: "montant_estime", label: rubrique === "entretien" ? "Budget HT (annuel si récurrent)" : "Estimation HT (€)", value: r.montant_estime || 0 },
        { type: "number", min: "0", step: "0.01", name: "devis_ht_travaux", label: "Devis HT (€)", value: d.devis_ht ?? "" },
        { type: "select", name: "tva_travaux", label: "TVA travaux", value: String(d.tva_travaux ?? ""), options: [{value:"",label:"À préciser"},...travauxTvaRates.map(value=>({value,label:value.replace(".",",")+" %"}))] },
        { type: "number", min: "0", step: "0.01", name: "montant_reel", label: "Réalisé HT (€)", value: r.montant_reel || 0 },
        { type: "date", name: "date_prevue", label: "Date prévue (si connue)", value: r.date_prevue || "" },
        { type: "date", name: "date_realisation", label: "Date de réception", value: r.date_realisation || "" },
        { type: "textarea", name: "description", label: "Description", value: r.description || "" },
        { type: "textarea", name: "note_matt_travaux", label: "Annotation Matthieu / arbitrage", value: d.note_matt || "" },
        { type: "textarea", name: "notes_travaux", label: "Observations / décisions", value: d.notes || "" }
      ], "travaux"));
      this.setTravauxRubrique(document.getElementById("edit-form"));
    },
    setTravauxRubrique(form) {
      const entretien = form.elements.rubrique_travaux.value === "entretien";
      form.elements.tva_travaux.disabled = entretien;
      form.elements.tva_travaux.closest("label").hidden = entretien;
      const estimateLabel = form.elements.montant_estime.closest("label");
      estimateLabel.firstChild.textContent = entretien ? "Budget HT (annuel si récurrent)" : "Estimation HT (€)";
      for (const name of ["categorie_entretien","frequence_entretien","budget_entretien","exclure_budget_entretien"]) {
        const field = form.elements[name];
        field.disabled = !entretien;
        field.closest("label").hidden = !entretien;
      }
    },
    openEtude(id) {
      if (!ensureAdminAction()) return;
      const row = id ? state.data.travaux.find(t=>t.id===id) : {statut:etudeStatuses[0]};
      if (!row) return;
      const d = travauxDetails(row);
      if (id && d.rubrique!=="etude") return;
      const statuses = [...new Set([...etudeStatuses,row.statut])].filter(Boolean);
      openModal(id ? "Modifier l’étude" : "Ajouter une étude",formHtml([
        {type:"hidden",name:"id",value:row.id || ""},
        {name:"titre",label:"Intitulé de l’étude",value:row.titre || "",required:true},
        {type:"select",name:"statut",label:"Statut",value:row.statut,options:statuses.map(value=>({value,label:value}))},
        {type:"textarea",name:"description",label:"Problématique concernée",value:row.description || "",required:true},
        {type:"select",name:"local_id",label:"Local",value:row.local_id,options:options("locaux","Ensemble du bâtiment")},
        {name:"localisation",label:"Lieu / sous-zone",value:d.localisation || ""},
        {name:"entreprise",label:"Intervenant",value:row.entreprise || ""},
        {name:"periode",label:"Précision sur la période",value:d.etude_periode || ""},
        {type:"date",name:"debut",label:"Début de l’étude",value:d.etude_debut || ""},
        {type:"date",name:"fin",label:"Fin / échéance de l’étude",value:d.etude_fin || ""},
        {type:"number",name:"cout_estime",label:"Coût estimé de l’étude (€ HT)",value:d.etude_cout_estime_ht ?? "",step:"0.01",min:"0"},
        {type:"number",name:"cout_reel",label:"Coût réel de l’étude (€ HT)",value:d.etude_cout_reel_ht ?? "",step:"0.01",min:"0"},
        {type:"textarea",name:"observations",label:"Observations détaillées",value:d.etude_observations || d.notes || ""}
      ],"travaux","saveEtude"));
    },
    async saveEtude(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const data = readForm(form);
        const row = data.id ? state.data.travaux.find(t=>t.id===data.id) : {};
        if (!row || (data.id && travauxDetails(row).rubrique!=="etude")) throw new Error("Étude introuvable.");
        if (!data.titre.trim() || !data.description.trim()) throw new Error("Indiquez un intitulé et une problématique.");
        if (data.debut && data.fin && data.fin<data.debut) throw new Error("L’échéance ne peut pas précéder le début de l’étude.");
        const detail = {...travauxDetails(row),version_travaux:1,rubrique:"etude",localisation:data.localisation,
          etude_debut:data.debut || null,etude_fin:data.fin || null,etude_periode:data.periode,
          etude_cout_estime_ht:data.cout_estime==="" ? null : money(data.cout_estime),
          etude_cout_reel_ht:data.cout_reel==="" ? null : money(data.cout_reel),etude_observations:data.observations};
        await dbSave("travaux",{...(data.id ? {id:data.id} : {}),titre:data.titre.trim(),description:data.description.trim(),local_id:data.local_id || null,
          entreprise:data.entreprise,statut:data.statut,observations:JSON.stringify(detail)});
        state.data.travaux = await dbList("travaux");
        closeModal();
        render();
        toast("Étude enregistrée");
      } catch (error) { toast(error.message || "Enregistrement impossible."); }
      finally { submit.disabled = false; }
    },
    async openRemuneration(id) {
      if (!ensureAdminAction()) return;
      try { state.data.loyers_mensuels = await dbList("loyers_mensuels"); }
      catch (error) { toast(error.message || "Impossible de charger le pointage du mois"); return; }
      try { state.data.baux = await dbList("baux"); }
      catch (error) { toast(error.message || "Impossible de charger les loyers habituels"); return; }
      const requestedMonth = `${state.year}-${state.month.slice(5, 7)}-01`;
      const r = state.data.remuneration_gerant.find((x) => x.id === id)
        || state.data.remuneration_gerant.find((x) => x.mois === requestedMonth)
        || { mois: requestedMonth, bareme_km: 0.636, autres_frais_inclus_total: state.year !== "2026", prime_responsabilite: 0 };
      openModal(`Remuneration - ${monthLabel(r.mois)}`, remunerationFormHtml(r));
      this.recalcRemunerationForm(document.getElementById("edit-form"));
    },
    exportKilometresPdf() {
      if (!ensureAdminAction()) return;
      const year = String(state.year);
      const trips = state.data.remuneration_gerant
        .filter(row => String(row.annee) === year)
        .flatMap(row => parseRemunerationDetails(row).interventions.map(line => ({
          date: String(line.date || "").slice(0, 10),
          month: String(row.mois || "").slice(0, 7),
          activity: line.activite || "Intervention de gestion",
          reason: line.motif_deplacement === "visite" ? "Visite de local" : "Intervention SCI",
          local: line.local || "",
          km: numberValue(line.km),
          rate: Number(row.bareme_km) || 0.636,
          excluded: line.non_facturable === true || line.motif_deplacement === "visite"
        })))
        .filter(trip => trip.km > 0 && !trip.excluded)
        .sort((a, b) => a.date.localeCompare(b.date) || a.month.localeCompare(b.month));

      if (!trips.length) return toast(`Aucun déplacement remboursable par la SCI en ${year}.`);
      const pdfEuro = value => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(Number(value) || 0);
      const totalKm = round2(trips.reduce((total, trip) => total + trip.km, 0));
      const totalAmount = round2(trips.reduce((total, trip) => total + round2(trip.km * trip.rate), 0));
      const monthlyTotals = new Map();
      trips.forEach(trip => {
        const current = monthlyTotals.get(trip.month) || { km: 0, amount: 0 };
        current.km += trip.km;
        current.amount += round2(trip.km * trip.rate);
        monthlyTotals.set(trip.month, current);
      });
      const monthlyRows = [...monthlyTotals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, values]) =>
        `<tr><td>${escapeHtml(monthLabel(`${month}-01`))}</td><td class="num">${values.km.toFixed(1)} km</td><td class="num">${pdfEuro(round2(values.amount))}</td></tr>`
      ).join("");
      const detailRows = trips.map((trip, index) =>
        `<tr><td>${index + 1}</td><td>${escapeHtml(fmtDate(trip.date) || monthLabel(`${trip.month}-01`))}</td><td>${escapeHtml(trip.activity)}</td><td>${escapeHtml(trip.reason)}</td><td>${escapeHtml(trip.local || "—")}</td><td class="num">${trip.km.toFixed(1)}</td><td class="num">${pdfEuro(trip.rate)}</td><td class="num">${pdfEuro(round2(trip.km * trip.rate))}</td></tr>`
      ).join("");
      const printWindow = window.open("", "_blank");
      if (!printWindow) return toast("Autorisez les fenêtres pop-up pour générer le justificatif.");
      const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Justificatif_frais_kilometriques_${year}</title>
        <style>
          *{box-sizing:border-box}body{font:13px Arial,sans-serif;color:#202b36;margin:32px auto;max-width:1000px;padding:0 22px}
          h1{font-size:22px;color:#17395d;margin:0 0 6px}h2{font-size:15px;color:#17395d;margin:26px 0 8px}
          .sub{color:#5d6b78;margin:0 0 22px}.identity{border:1px solid #cbd5df;padding:12px;margin:16px 0;line-height:1.7}
          .totals{display:flex;gap:12px;margin:16px 0}.total{flex:1;border:1px solid #cbd5df;padding:12px}.total b{display:block;font-size:18px;color:#17395d;margin-top:5px}
          table{width:100%;border-collapse:collapse;font-size:11px}th,td{border:1px solid #cbd5df;padding:7px;text-align:left;vertical-align:top}th{background:#edf3f8;color:#17395d}
          .num{text-align:right;white-space:nowrap}.note{margin-top:12px;color:#5d6b78;font-size:11px}.signature{margin-top:42px;display:grid;grid-template-columns:1fr 1fr;gap:40px}
          .signature div{border-top:1px solid #8996a3;padding-top:8px}.actions{margin-bottom:18px}.actions button{padding:9px 14px;border:0;background:#17395d;color:white;border-radius:5px;cursor:pointer}
          @page{size:A4 landscape;margin:12mm}@media print{body{max-width:none;margin:0;padding:0}.actions{display:none}tr{break-inside:avoid}}
        </style></head><body>
        <div class="actions"><button onclick="window.print()">Imprimer / Enregistrer en PDF</button></div>
        <h1>SCI RUVELON — Justificatif de frais kilométriques</h1><p class="sub">Exercice ${escapeHtml(year)} · Établi le ${escapeHtml(fmtDate(today()))}</p>
        <div class="identity"><b>Gestionnaire :</b> Michel Bidal<br><b>Objet :</b> déplacements professionnels réalisés pour la SCI RUVELON<br><b>Base de calcul :</b> kilomètres aller-retour × barème indiqué dans le suivi mensuel.</div>
        <div class="totals"><div class="total">Kilomètres remboursables<b>${totalKm.toFixed(1)} km</b></div><div class="total">Total des frais kilométriques<b>${pdfEuro(totalAmount)}</b></div></div>
        <h2>Récapitulatif mensuel</h2><table><thead><tr><th>Mois</th><th class="num">Kilomètres</th><th class="num">Frais calculés</th></tr></thead><tbody>${monthlyRows}</tbody><tfoot><tr><th>Total ${escapeHtml(year)}</th><th class="num">${totalKm.toFixed(1)} km</th><th class="num">${pdfEuro(totalAmount)}</th></tr></tfoot></table>
        <h2>Détail des déplacements remboursables</h2><table><thead><tr><th>N°</th><th>Date</th><th>Activité</th><th>Motif</th><th>Local / destination</th><th class="num">Km A/R</th><th class="num">Barème / km</th><th class="num">Montant</th></tr></thead><tbody>${detailRows}</tbody><tfoot><tr><th colspan="5">Total ${escapeHtml(year)}</th><th class="num">${totalKm.toFixed(1)}</th><th></th><th class="num">${pdfEuro(totalAmount)}</th></tr></tfoot></table>
        <p class="note">Les visites de locaux et les déplacements déclarés non facturables à la SCI sont exclus de ce justificatif. Les montants sont calculés à partir des kilomètres et barèmes enregistrés dans l’outil ; ce document est un état de suivi à transmettre au comptable, et non une facture.</p>
        <div class="signature"><div>Signature du gestionnaire<br>Michel Bidal</div><div>Visa / contrôle comptable</div></div>
        </body></html>`;
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
    },
    async prepareRemunerationYear() {
      if (!ensureAdminAction()) return;
      for (let i = 1; i <= 12; i++) {
        const mois = `${state.year}-${String(i).padStart(2, "0")}-01`;
        if (!state.data.remuneration_gerant.some((r) => r.mois === mois)) {
          await dbSave("remuneration_gerant", { annee: Number(state.year), mois, autres_frais_inclus_total: state.year !== "2026" });
        }
      }
      await refresh("Mois crees");
    },
    openAnnualKmDeclaration() {
      if (!ensureAdminAction()) return;
      const row = state.data.declarations_comptables_gerant.find((item) => Number(item.annee) === Number(state.year)) || {};
      openModal(`Déclaration comptable annuelle · ${state.year}`, annualKmDeclarationForm(row));
    },
    async saveAnnualKmDeclaration(form) {
      if (!ensureAdminAction() || !form.reportValidity()) return;
      const base = readForm(form);
      const year = Number(base.annee);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return toast("Année invalide.");
      const existing = state.data.declarations_comptables_gerant.find((item) => Number(item.annee) === year);
      await dbSave("declarations_comptables_gerant", {
        id: base.id || existing?.id || "",
        annee: year,
        montant_frais_km: numberValue(base.montant_frais_km),
        transmis: !!base.transmis,
        date_transmission: base.date_transmission || null,
        reference: String(base.reference || "").trim()
      });
      closeModal();
      await refresh("Déclaration annuelle enregistrée");
    },
    async saveRemuneration(form) {
      if (!ensureAdminAction()) return;
      this.recalcRemunerationForm(form);
      const base = readForm(form);
      const totals = remunerationDetailTotals(form, true);
      const mois = monthDate(String(base.mois || "").slice(0, 7));
      const existing = state.data.remuneration_gerant.find((row) => row.mois === mois && row.id !== base.id);
      const notes = String(base.detail_notes || "").trim();
      const details = {
        version: 1,
        encaissements_source: base.encaissements_source,
        encaissements_manuel_volontaire: base.encaissements_source === "manuel",
        encaissements: totals.encaissements,
        interventions: totals.interventions,
        primes: totals.primes,
        notes
      };
      const data = {
        id: base.id || (existing && existing.id) || "",
        annee: Number(String(mois).slice(0, 4)),
        mois,
        encaissements_ht: totals.encaissementsHt,
        heures: totals.heures,
        km: totals.km,
        bareme_km: totals.baremeKm,
        loyer_reference_prime: round2(totals.primes.reduce((sum, line) => sum + numberValue(line.loyer_reference), 0)),
        situation_prime: totals.primeEdl ? "Montant manuel" : "Aucune prime",
        taux_prime: 0,
        prime_edl: totals.primeEdl,
        prime_responsabilite: totals.primeResponsabilite,
        autres_frais: totals.autresFrais,
        autres_frais_inclus_total: !!base.autres_frais_inclus_total,
        note_prime: totals.primes.map((line) => [line.date, line.local, line.type, euro(line.prime)].filter(Boolean).join(" - ")).join(" | "),
        observations: JSON.stringify(details)
      };
      await dbSave("remuneration_gerant", data);
      closeModal();
      await refresh("Suivi mensuel enregistre");
    },
    async savePassword(form) {
      if (!sb) return toast("Base en ligne non configuree.");
      const data = readForm(form);
      const password = String(data.new_password || "");
      const confirmPassword = String(data.confirm_password || "");
      if (password.length < 8) return toast("Le mot de passe doit faire au moins 8 caracteres.");
      if (password !== confirmPassword) return toast("Les deux mots de passe ne correspondent pas.");
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      closeModal();
      toast("Mot de passe modifie.");
    },
    async save(table, form) {
      if (!ensureAdminAction()) return;
      const data = readForm(form);
      if (table === "travaux") {
        if (!form.reportValidity()) return;
        const previous = state.data.travaux.find(t => t.id === data.id);
        const details = travauxDetails(previous || {});
        details.version_travaux = 1;
        details.rubrique = data.rubrique_travaux === "entretien" ? "entretien" : "travaux";
        if (details.rubrique === "entretien") {
          details.entretien_categorie = data.categorie_entretien;
          details.entretien_frequence = data.frequence_entretien;
          details.budget_indique = data.budget_entretien === "" ? null : money(data.budget_entretien);
          details.entretien_exclure_budget = !!data.exclure_budget_entretien;
        }
        details.origine = Object.hasOwn(travauxOrigins,data.origine_travaux) ? data.origine_travaux : "nouveau";
        details.annee = data.annee_cible ? Number(data.annee_cible) : (data.date_prevue ? Number(data.date_prevue.slice(0,4)) : null);
        details.localisation = data.localisation_travaux;
        const devisHt = data.devis_ht_travaux === "" ? null : money(data.devis_ht_travaux);
        if (devisHt !== details.devis_ht) delete details.devis_ttc;
        details.devis_ht = devisHt;
        if (details.rubrique === "travaux") details.tva_travaux = travauxTvaRates.includes(data.tva_travaux) ? Number(data.tva_travaux) : null;
        delete data.tva_travaux;
        details.note_matt = data.note_matt_travaux;
        details.notes = data.notes_travaux;
        data.observations = JSON.stringify(details);
        ["annee_cible","localisation_travaux","devis_ht_travaux","notes_travaux","note_matt_travaux","origine_travaux","rubrique_travaux","categorie_entretien","frequence_entretien","budget_entretien","exclure_budget_entretien"].forEach(k => delete data[k]);
        data.local_id = data.local_id || null;
        data.date_prevue = data.date_prevue || null;
        data.date_realisation = data.date_realisation || null;
        data.montant_estime = money(data.montant_estime);
        data.montant_reel = money(data.montant_reel);
      }
      if (table === "baux") {
        this.recalcBailForm(form);
        if (!form.reportValidity()) return;
        data.loyer_ht = round2((Number(data.total_ttc_charges) - Number(data.charges_mensuelles)) / 1.2);
        data.charges_mensuelles = money(data.charges_mensuelles);
        data.tva = 20;
        ["date_fin", "date_prochaine_revision", "date_effet_revision"].forEach((field) => { data[field] = data[field] || null; });
        ["indice_revision_base", "indice_revision_nouveau"].forEach((field) => { data[field] = data[field] ? Number(data[field]) : null; });
        data.indice_revision_type = data.indice_revision_type || null;
        delete data.total_ttc_charges;
        delete data.loyer_ttc_calcule;
        delete data.tva_montant_calcule;
      }
      if (table === "locaux") {
        const tvaRate = Math.max(0, Number(data.tva_loyer) || 0);
        const ht = money(data.loyer_ht);
        const ttc = money(data.loyer_ttc);
        if (ht > 0) data.loyer_ttc = money(ht * (1 + tvaRate / 100));
        else if (ttc > 0) {
          data.loyer_ht = money(ttc / (1 + tvaRate / 100));
          data.loyer_ttc = ttc;
        }
      }
      if (table === "loyers_mensuels") {
        data.mois = monthDate(String(data.mois).slice(0, 7));
        data.loyer_ht = money(data.loyer_ht);
        data.tva = money(data.tva);
        data.loyer_ttc = money(data.loyer_ttc || (data.loyer_ht + data.tva));
        data.charges_mensuelles = money(data.charges_mensuelles);
        data.total_attendu = money(data.total_attendu || (data.loyer_ttc + data.charges_mensuelles));
        data.total_paye = Math.min(money(data.total_paye), data.total_attendu);
        if (data.paiement_controle) data.total_paye = data.total_attendu;
        delete data.tva_taux;
      }
      if (table === "baux") {
        delete data.loyer_ht_revise_calcule;
        delete data.regularisation_ttc_calculee;
      }
      await dbSave(table, data);
      closeModal();
      await refresh("Enregistre");
    },
    async signOut() {
      if (sb) await sb.auth.signOut();
      location.reload();
    }
  };

  function primeRate(situation) {
    if (situation === "Sans interruption") return 1;
    if (situation === "Interruption moins 1 mois") return 0.5;
    if (situation === "Interruption plus 1 mois") return 0.25;
    return 0;
  }

  initInstall();
  initAuth();
  $("#modal-close").addEventListener("click", closeModal);
  initSession().catch((err) => showLoginMessage(err.message || String(err)));
})();
