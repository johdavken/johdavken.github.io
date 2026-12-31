/* =======================================================================
 * Resin.Tools / ResinTimer — app.js
 * Organization pass:
 * - Wrap in one module scope (IIFE) to avoid globals
 * - Add section headers for easier navigation
 * - No functional changes intended
 * ======================================================================= */
(() => {
  "use strict";

  
  /* ============================
   * Versioning + storage keys
   * ============================ */
  const APP_VERSION = "0.17";

    const LS_SESSION_KEY = "resinTimer.session.v0.09";
    const LS_CONFIGS_KEY  = "resinTimer.configs.v0.09";
    const LS_WORKSPACE_KEY = "resinTimer.workspace.v0.16";
    const LS_NAV_EXPANDED_KEY = "resinTimer.navExpanded.v0.01";
    // Which native alarm ids this device has handed to Android's AlarmManager.
    // Persisted because AlarmManager outlives the page: alarms scheduled by a
    // previous run are still armed in the OS, and only a record of their ids
    // lets a fresh run cancel the ones that no longer apply.
    const LS_SCHEDULED_ALARMS_KEY = "resinTimer.scheduledAlarms.v0.01";
    const LS_CHANGEOVER_WIZARD_KEY = "resinTimer.changeoverWizard.v0.01";
    const LS_PRODUCTION_ESTIMATE_KEY = "resinTimer.productionEstimate.v0.01";
    // Recipe matrix orientation is presentation-only. Keep it outside the
    // session/active-job/configuration payloads so it can never travel over
    // RT Sync or become part of a saved recipe/workspace configuration.
    const LS_RECIPE_LAYER_ORIENTATION_KEY = "resinTimer.recipeLayerOrientation.v0.01";

    const DETAILS_IDS = [
      "lineSetupBlock",
      "lineSyncBlock",
      "weightsBlock",
      "splitsBlock",
      "resultsBlock",
      "productionSummaryBlock",
      "toolsBlock",
      "changelogBlock"
    ];

    const HOPPERS_PER_LAYER = 6;

  
  /* ============================
   * App state
   * ============================ */
  const state = {
      lineRate: 0,
      lineType: 3,
      changeoverTime: "",
      changeoverSetAt: null, // epoch ms the changeover field was last edited; used to flag a stale/forgotten deadline
      offsets: {},
      layers: [],
      // The planned recipe for the upcoming changeover, held as an ordinary
      // recipe payload (see next-recipe.js) or null when nothing is planned.
      // Deliberately not a second `layers` array: a recipe payload carries no
      // tracking, pump-off, receiver weight or hopper dimensions, so the
      // planned recipe cannot accumulate operational state of its own.
      nextRecipe: null,
      // Resin code -> scanned lot number, for whichever recipe the code
      // belongs to. Job/scan-specific, not a recipe-definition field: it is
      // never read by createRecipePayload/applyRecipePayload, so it can never
      // be saved into a reusable Saved Recipe and never rides along inside
      // state.nextRecipe's own payload. Set only when a recipe scan or Saved
      // Recipe is applied (see applyRecipeToActivePage) - a fresh apply fully
      // replaces it, exactly as it fully replaces the recipe itself.
      resinLots: {},
      // Same idea, for the Next page. Kept as its own sibling field rather
      // than inside state.nextRecipe, because commitNextRecipeWorking()
      // rebuilds state.nextRecipe from scratch via createRecipePayload on
      // every save - anything stored inside that payload would not survive
      // the operator's next keystroke.
      nextRecipeLots: {},
      prodResinLb: 0,
      scrapResinLb: 0,
      density: "comfort",
      theme: "industrial-slate",
      timeFormat: "12",
      // Desktop-only presentation preference for the selected stage in the
      // workspace side rail. It remains local when an RT Sync job arrives,
      // like the other Display settings below.
      desktopRailStyle: "filled",
      recipeLayerOrientation: "left",
      // Which scan source a tap on the mobile Scan action goes straight to.
      // "ask" preserves the original 3-source popup unchanged; picking a
      // specific source skips that popup entirely. Mobile/touch-only
      // preference (see .recipeScanHideDesktop on its own displaySheet
      // field) since scanning itself has no desktop entry point.
      defaultScanAction: "ask",
      surfaceStyle: "divided",
      mobileTileStyle: "minimal",
      mobileBackgroundStyle: "theme-native",
      mobileTimelineAlarm: false,
      pumpOffAlarmSoundUri: null,
      pumpOffAlarmSoundName: "Default alarm sound",
      pumpOffAlarmVibrate: true,
      gauge: 0,
      // Legacy compatibility only. Current labels are derived from the
      // selected RT Sync workspace and never from this stored preference.
      hopperNamingLine9: "standard",
      showPumpOffTracked: false, // show pump-off items in Timeline
      // Next resin ("Enhanced tracking"): show each tracked hopper's incoming
      // resin from the planned Next Recipe on its Timeline row. A per-device
      // display preference, like showPumpOffTracked - see applySharedActiveJob.
      // Surfaced only in the Timeline Display sheet now, not as its own switch.
      timelineNextResin: false,
      // Whether hookup source labels appear inline on Timeline rows, and for
      // which side: "hide" | "current" | "current-next". Per-device display
      // preference. "current-next" only draws a Next source when the Next
      // resin is also shown (timelineNextResin).
      timelineSourceLabels: "hide",
      // Hookup source labels for Current and Next recipe positions, keyed by
      // physical hopper slot "<layer>:<index>" (see hookup-sources.js).
      // Operational job state - travels with the active job like resinLots.
      hookupSources: { current: {}, next: {} },
      mobileTimelineOnly: false,
      mobileRecipeOnly: false,
      smartHoppersEnabled: false, // local display preference
      // Physical dimension shared by every receiver hopper in this workspace.
      // Per-hopper circumference remains in legacy payloads only so older
      // sessions/profiles can be migrated without losing their values.
      hopperCircumference: 0

    };

  
  /* ============================
   * DOM helpers
   * ============================ */
  const $ = (id) => document.getElementById(id);
  const validation = window.PolynValidation;
  const calculators = window.PolynCalculators;
  const windingTension = window.PolynWindingTension;
  const resinCatalog = window.PolynResinCatalog;
  const resinLookup = window.PolynLookup;
  const activeJob = window.PolynActiveJob;
  // Read-only window onto committed state for the Station console. Optional
  // by design: the app runs identically when it is absent.
  const stationBridge = window.PolynStationStateBridge || null;
  // The write direction: Station's command contract and command bridge.
  // Both optional, like the state bridge - the floor UI must start without
  // them. The handle is the only thing that can disconnect the executor.
  const stationCommands = window.PolynStationCommandBridge || null;
  const stationCommandContract = window.PolynStationCommandContract || null;
  // The line connection as Station may see it, and the RT Sync actions it
  // may ask for - the same closures the floor UI's own buttons call. Optional
  // like the other two; the handle is the only thing that can publish.
  const stationConnection = window.PolynStationConnectionBridge || null;
  // The workspace's saved recipes as Station may see them, and the three
  // Recipe Book actions it may ask for - the same save, replace and refresh
  // the floor UI's own Recipe Book runs. Optional like the other three; the
  // handle is the only thing that can publish.
  const stationRecipes = window.PolynStationRecipesBridge || null;
  // The workspace's Receiver Weight Profiles as Station may see them, and
  // the Weight Profiles actions it may ask for - the same save, update,
  // load, rename, duplicate, delete and refresh the floor UI's own Weight
  // Profiles block runs. Optional like the others; the handle is the only
  // thing that can publish.
  const stationWeightProfiles = window.PolynStationWeightProfilesBridge || null;
  let stationCommandHandle = null;
  let stationBridgeHandle = null;
  let stationConnectionHandle = null;
  let stationRecipesHandle = null;
  let stationWeightProfilesHandle = null;
  // Listeners for PolynRtSyncBridge.onRecoveryDescriptorChange, told from
  // renderLineSync; never handed the state, only that it may have moved.
  const recoveryDescriptorListeners = new Set();
  const { parseChangeoverDate, formatTime, formatTimelineStart, isChangeoverStale } = window.PolynScheduling;
  const fmtTime = (date, baseDate) => formatTime(date, baseDate, state.timeFormat);
  const { writeJson } = window.PolynStorage;
  let lineSync = null;
  let lineSyncActionInFlight = false;
  let lineSyncBusyAction = "";
  // The message the most recent failed RT Sync action produced, kept so a
  // second presentation (Station) can report the same failure the floor UI
  // wrote into its own panel, without reading it back out of the DOM.
  let lastLineSyncErrorMessage = "";
  let lastRenderedLinkCodeQr = "";
  let pendingQrJoinCode = "";
  let rtSyncLinkHandlingReady = false;
  const queuedNativeRtSyncUrls = [];
  let workspaceConfigurations = null;
  let workspaceConfigurationWorkspaceId = "";
  let workspaceConfigurationRefreshInFlight = false;
  let workspaceConfigurationPending = null;
  let selectedWorkspaceConfigurationId = "";
  let productionEstimateTimer = null;
  let hopperRearrangement = null;
  const pumpOffAlertTimers = new Map();
  let pumpOffAudioContext = null;
  // These flags persist the touch Edit/Recipes disclosures across re-renders.
  // On desktop, splitsSavedRecipesOpen mirrors the Recipe Book page instead.
  let splitsBulkModeActive = false;
  let splitsSavedRecipesOpen = false;
  let splitsSavedRecipesSearch = "";
  // Recipe Edit "copy hoppers" / "paste hoppers" buffer: a positional list of
  // { resinName, pct } for the hoppers that were selected when Copy was
  // pressed. Runtime state - never saved to the session or synced - and the
  // phone replacement for the per-layer copy button in the grid header.
  let recipeCellClipboard = null;
  // Tablet/desktop per-layer Copy / Paste / Cancel: the name of the layer
  // currently armed for copying, or null when nothing is. Runtime state like
  // recipeCellClipboard - never saved, never synced - held at module level so
  // it survives the renderSplitsArea() a paste triggers. Deliberately a live
  // reference to a layer rather than a snapshot of one: pasting reads that
  // layer as it stands at paste time, exactly as the "Match X" button it
  // replaces did. Cleared when the page changes (a layer name means something
  // different on Current vs Next) and when the armed layer stops existing.
  let recipeLayerCopySource = null;
  // Desktop Recipe Setup's presentation mode, mirroring Receiver Hopper
  // Weights' own Summary/Edit split. "summary" is a read-only glance whose
  // only interaction is toggling tracking; "edit" carries the whole change
  // workflow (per-cell entry, multi-select bulk apply, rearrange). Module
  // level so it survives the re-renders that rearrange/apply trigger.
  // Never consulted on the compact mobile recipe, which keeps its existing
  // always-editable layout and its own separate bulk-mode toggle.
  let splitsViewMode = "summary";
  // Recipe grid: overlay each cell with the OTHER page's resin - current
  // while planning Next, planned while editing Current - so the two read
  // against each other. Off by default (crossed-out eye). One shared flag
  // for both pages, module level like splitsViewMode so it survives
  // renderSplitsArea() re-renders; not persisted, resets off each session.
  let recipeShowCrossResinOverlay = false;
  // Receiver Hopper Weights' own Summary/Edit mode, on the same footing.
  // Module level so it survives the re-renders that toggling Smart Hoppers,
  // loading a profile or changing layer count all trigger - resetting an
  // operator back to Summary mid-edit each time was its own small annoyance.
  // Shared by both render paths; renderWeightsArea splits on isDesktopLayout(),
  // so "desktop" and "mobile" here already mean pointer vs touch.
  let weightsViewMode = "summary";
  let mobileWeightProfilesOpen = false;
  let mobileWeightProfilesSearch = "";
  // Persists across renderSplitsArea() re-renders (e.g. after a rearrange
  // move) so the mobile layer view stays where the operator left it instead
  // of jumping back to Layer A on every redraw.
  let lastActiveMobileLayer = "";
  // For handleAndroidBack (below): lets it ask "is bulk edit active" and
  // exit it without duplicating each render closure's own logic. exit*
  // are rebound whenever their owning render function runs, so they
  // always call the current closure's real setBulkMode/finishRearrangement.
  let weightsBulkModeActive = false;
  let exitWeightsBulkModeFn = null;
  let exitSplitsBulkModeFn = null;
  let exitRearrangeModeFn = null;
  // Timeline clock ticker (see refreshTimelinePresentation): the last flat/
  // changeoverDate validateAndCompute actually computed from real data.
  // Ticks re-render from these on a timer without recomputing weights/rates
  // or touching state - only the time-derived fields (startByText, isLate,
  // the footer's "in X min") can go stale between data changes.
  let lastTimelineFlat = null;
  let lastTimelineChangeoverDate = null;
  let timelineTickerStarted = false;
  // RT Sync's own connected/disconnected toggle (disconnectLocal) leaves
  // selectedWorkspaceId untouched, so renderLineSync's workspace-change check
  // alone misses it - tracked separately to still trigger a native alarm
  // resync when a workspace disconnects without switching.
  let lastLineSyncConnectedState = null;
  // Which native Timeline alarm notification ids are currently scheduled,
  // so a resync can cancel exactly the ones that no longer apply (untracked,
  // pumped off, removed) instead of cancelling-and-rescheduling everything.
  //
  // Rehydrated from localStorage at startup, and that is not an optimization -
  // it is the difference between a stale alarm being cancelled and it firing.
  // AlarmManager alarms survive the page that scheduled them, so with an
  // in-memory-only set a cold start believed it had scheduled nothing and
  // cancelled nothing: pump off a hopper on the line PC while the phone's app
  // is closed, reopen the phone, and the orphaned alarm was never in the
  // cancel list and went off anyway.
  let scheduledTimelineNotificationIds = new Set();
  // Recipe Setup's Scan popup is rebuilt on every renderSplitsArea() call.
  // Its outside-click/Escape handlers live once at module scope, so they
  // always act on the current instance without stacking listeners across
  // renders.
  let splitsScanShortcut = null;
  // The Recipe panel's mobile icon guide (#recipeInfoLegend), the Timeline
  // and RT Sync starter guides (#timelineInfoGuide / #lineSyncInfoGuide),
  // and the Scan popup all close on an outside click / Escape. Their hook*()
  // helpers stop each guide's own summary click from bubbling to the panel
  // <summary> it is nested in, so opening a guide never toggles the panel.
  function positionViewportOverflowMenu(summary, popup){
    if (!summary || !popup) return;
    const anchorRect = summary.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();
    const margin = 8;
    const canOpenBelow = window.innerHeight - anchorRect.bottom - margin >= popupRect.height + 8;
    const openAbove = !canOpenBelow && anchorRect.top - margin >= popupRect.height + 8;
    const top = openAbove
      ? Math.max(margin, anchorRect.top - popupRect.height - 4)
      : Math.min(window.innerHeight - popupRect.height - margin, anchorRect.bottom + 4);
    const left = Math.min(Math.max(margin, anchorRect.right - popupRect.width), window.innerWidth - popupRect.width - margin);
    popup.style.position = "fixed";
    popup.style.top = `${top}px`;
    popup.style.left = `${left}px`;
    popup.style.right = "auto";
    popup.style.zIndex = "1000";
  }

  document.addEventListener("click", event=>{
    if (splitsScanShortcut?.open && !splitsScanShortcut.contains(event.target)) splitsScanShortcut.open = false;
    const infoLegend = document.getElementById("recipeInfoLegend");
    if (infoLegend?.open && !infoLegend.contains(event.target)) infoLegend.open = false;
    const timelineInfoGuide = document.getElementById("timelineInfoGuide");
    if (timelineInfoGuide?.open && !timelineInfoGuide.contains(event.target)) timelineInfoGuide.open = false;
    const lineSyncInfoGuide = document.getElementById("lineSyncInfoGuide");
    if (lineSyncInfoGuide?.open && !lineSyncInfoGuide.contains(event.target)) lineSyncInfoGuide.open = false;

    const openOverflowMenus = document.querySelectorAll(".mobileSavedRecipeOverflow[open], .workspaceConfigurationOverflow[open]");
    if (openOverflowMenus.length){
      openOverflowMenus.forEach(details=>{
        if (!details.contains(event.target)) details.open = false;
      });
    }

    const summary = event.target.closest?.(".mobileSavedRecipeOverflow > summary, .mobileWeightProfilesSheet .workspaceConfigurationOverflow > summary");
    if (summary){
      const menu = summary.parentElement;
      const popup = menu?._overflowPopup || menu.querySelector(":scope > .mobileSavedRecipeMenu, :scope > .workspaceConfigurationOverflowMenu");
      if (menu && popup){
        menu._overflowPopup = popup;
        window.setTimeout(()=>{
          if (menu.open){
            document.body.append(popup);
            positionViewportOverflowMenu(summary, popup);
          }else{
            menu.append(popup);
            popup.style.position = "";
            popup.style.top = "";
            popup.style.left = "";
            popup.style.right = "";
            popup.style.zIndex = "";
          }
        }, 0);
      }
    }
  });

  const repositionOpenOverflowMenus = ()=>{
    document.querySelectorAll(".mobileSavedRecipeOverflow[open], .workspaceConfigurationOverflow[open]").forEach(details=>{
      const summary = details.querySelector(":scope > summary");
      const popup = details._overflowPopup || details.querySelector(":scope > .mobileSavedRecipeMenu, :scope > .workspaceConfigurationOverflowMenu");
      if (summary && popup && popup.parentElement === document.body) positionViewportOverflowMenu(summary, popup);
    });
  };
  window.addEventListener("scroll", repositionOpenOverflowMenus, true);
  window.addEventListener("resize", repositionOpenOverflowMenus);
  document.addEventListener("keydown", event=>{
    if (event.key === "Escape" && splitsScanShortcut?.open){
      splitsScanShortcut.open = false;
      splitsScanShortcut.querySelector(":scope > summary")?.focus();
    }
    const infoLegend = document.getElementById("recipeInfoLegend");
    if (event.key === "Escape" && infoLegend?.open){
      infoLegend.open = false;
      infoLegend.querySelector(":scope > summary")?.focus();
    }
    const timelineInfoGuide = document.getElementById("timelineInfoGuide");
    if (event.key === "Escape" && timelineInfoGuide?.open){
      timelineInfoGuide.open = false;
      timelineInfoGuide.querySelector(":scope > summary")?.focus();
    }
    const lineSyncInfoGuide = document.getElementById("lineSyncInfoGuide");
    if (event.key === "Escape" && lineSyncInfoGuide?.open){
      lineSyncInfoGuide.open = false;
      lineSyncInfoGuide.querySelector(":scope > summary")?.focus();
    }
  });

  function snapshotSharedActiveJob(){
    return activeJob.snapshotActiveJob(state, APP_VERSION);
  }

  function notifyActiveJobMutation(options){
    lineSync?.notifyActiveJobMutation(options);
  }

  // "workspaceConfigurationsStatus" (plural) was the old, now-removed
  // standalone Line Configurations panel's own status line. That panel is
  // gone from index.html, but this generic status setter is still the sole
  // feedback path for save/update/rename/duplicate/delete/favorite/load
  // results from *both* remaining surfaces - Recipe Setup's Saved Recipes
  // panel and Line Setup's Receiver Weight Profiles panel - so it writes to
  // both of their status lines rather than one nonexistent element. A given
  // action only ever really concerns one of the two, but showing the same
  // confirmation/error in both is harmless and far better than the silent
  // no-op this was reaching before.
  function workspaceConfigurationStatus(message){
    [$("splitsSavedRecipesStatus"), $("setupWeightProfilesStatus"), $("mobileWeightProfilesStatus")].forEach(el=>{ if(el){ el.textContent=message||""; el.hidden=!message; } });
  }
  // Shared by both surfaces that list shared configurations: Line
  // Configurations' own Receiver Weight Profiles/Recipes sections, and
  // Recipe Setup's Saved Recipes panel (recipes only - see renderSplitsSavedRecipes).
  // Both read from the same workspaceConfigurations service/cache, so a
  // selection or mutation made from either surface is reflected in both -
  // select() below re-renders through renderWorkspaceConfigurations, which
  // always refreshes Recipe Setup's copy too.
  function renderConfigurationList(host,items,kind,syncState,{ showRowActions = true } = {}){
    host.replaceChildren();
    if(!items.length){ const empty=document.createElement("div"); empty.className="muted"; empty.textContent=kind==="recipe"?"No shared recipes saved for this workspace.":"No shared weight profiles saved for this workspace."; host.append(empty); return; }
    items.forEach(item=>{ const row=document.createElement("div"); row.className="workspaceConfigurationRow"; row.tabIndex=0; row.setAttribute("role","group"); row.setAttribute("aria-label",`${item.name} configuration`); const select=()=>{selectedWorkspaceConfigurationId=item.id; renderWorkspaceConfigurations(syncState);}; const selected=selectedWorkspaceConfigurationId===item.id; row.classList.toggle("selected",selected); row.addEventListener("click",event=>{if(!event.target.closest("button,summary,.workspaceConfigurationOverflow")) select();}); row.addEventListener("keydown",event=>{if((event.key==="Enter"||event.key===" ")&&!event.target.closest("button,summary")){event.preventDefault();select();}}); const info=document.createElement("div"); info.className="workspaceConfigurationInfo"; const title=document.createElement("strong"); if(item.favorite){const star=document.createElement("span");star.className="workspaceConfigurationFavorite";star.setAttribute("aria-label","Favorite recipe");star.textContent="★";title.append(star," ");} title.append(item.name); const meta=document.createElement("small"); const count=kind==="recipe"&&Array.isArray(item.payload?.layers)?item.payload.layers.reduce((n,layer)=>n+(Array.isArray(layer?.hoppers)?layer.hoppers.filter(h=>typeof h?.resin_name==="string"&&h.resin_name.trim()).length:0),0):kind!=="recipe"&&Array.isArray(item.payload?.layers)?item.payload.layers.reduce((n,layer)=>n+(Array.isArray(layer?.receiver_weights_lb)&&layer.receiver_weights_lb.length===6?6:0),0):null; meta.textContent=`${item.payload.line_type} Layer${count===null?"":` · ${count} ${kind==="recipe"?"assigned hoppers":"receiver weights"}`} · Updated ${item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : "unknown"}`; info.append(title,meta); row.append(info); if(selected&&showRowActions){const actions=document.createElement("div"); actions.className="workspaceConfigurationActions"; const action=(label,fn,cls="secondary")=>{const b=document.createElement("button");b.type="button";b.className=cls;b.textContent=label;b.addEventListener("click",event=>{event.stopPropagation();fn();});return b;}; actions.append(action("Load",()=>previewWorkspaceConfiguration(item),"primary"),action("Update",()=>openWorkspaceConfigurationDialog("update",item))); const menu=document.createElement("details"); menu.className="workspaceConfigurationOverflow"; menu.addEventListener("click",event=>event.stopPropagation()); menu.addEventListener("toggle",()=>{const sheet=menu.closest(".mobileWeightProfilesSheet"); if(sheet) sheet.classList.toggle("profileMenuOpen",menu.open); if(menu.open){ window.requestAnimationFrame(()=>{const anchor=summary.getBoundingClientRect(); const popup=menuActions.getBoundingClientRect(); const margin=8; const top=Math.max(margin,anchor.top-popup.height-4); const left=Math.min(Math.max(margin,anchor.right-popup.width),window.innerWidth-popup.width-margin); menuActions.style.position="fixed"; menuActions.style.top=`${top}px`; menuActions.style.left=`${left}px`; menuActions.style.right="auto";});}else{menuActions.style.position="";menuActions.style.top="";menuActions.style.left="";menuActions.style.right="";}}); const summary=document.createElement("summary"); summary.setAttribute("aria-label",`More actions for ${item.name}`); summary.textContent="⋯"; const menuActions=document.createElement("div"); menuActions.className="workspaceConfigurationOverflowMenu"; const menuAction=(label,fn,cls="secondary")=>{const button=action(label,()=>{menu.open=false;fn();},cls);menuActions.append(button);}; menuAction("Rename",()=>openWorkspaceConfigurationDialog("rename",item)); menuAction("Duplicate",()=>openWorkspaceConfigurationDialog("duplicate",item)); if(kind==="recipe") menuAction(item.favorite?"Unfavorite":"Favorite",()=>mutateWorkspaceConfiguration("favorite",item)); menuAction("Delete",()=>{if(confirm(`Delete shared configuration “${item.name}”?`)) mutateWorkspaceConfiguration("delete",item);},"danger"); menu.append(summary,menuActions); actions.append(menu); row.append(actions);} host.append(row); });
  }
  // Phone counterpart to wireSplitsSavedRecipesActions: one consolidated row
  // of actions sitting above the list, acting on whichever recipe is selected
  // in it. It carries the same set desktop offers minus Favorite, which the
  // phone Book no longer exposes at all (the star still shows on a row and
  // still sorts favourites first - only the toggle is desktop-only now).
  // Called from renderMobileSavedRecipeRows so every path that redraws the
  // list - including the two "no workspace" / "no service" early returns in
  // renderSplitsSavedRecipes - re-points these buttons at the current
  // selection. .onclick assignment (not addEventListener) keeps that
  // idempotent across repeated renders.
  function wireMobileSavedRecipeActions(items){
    const host=$("mobileSavedRecipesActions");
    if(!host) return;
    const selectedItem=items.find(item=>item.id===selectedWorkspaceConfigurationId) || null;
    const bind=(id,handler)=>{
      const button=$(id);
      if(!button) return;
      button.disabled=!selectedItem;
      button.setAttribute("aria-label",selectedItem?`${button.textContent} ${selectedItem.name}`:button.textContent);
      button.onclick=()=>{ if(selectedItem) handler(selectedItem); };
    };
    bind("mobileSavedRecipeLoadAction",item=>previewWorkspaceConfiguration(item));
    bind("mobileSavedRecipeUpdateAction",item=>openWorkspaceConfigurationDialog("update",item));
    bind("mobileSavedRecipeRenameAction",item=>openWorkspaceConfigurationDialog("rename",item));
    bind("mobileSavedRecipeDuplicateAction",item=>openWorkspaceConfigurationDialog("duplicate",item));
    bind("mobileSavedRecipeDeleteAction",item=>{ if(confirm(`Delete shared configuration “${item.name}”?`)) mutateWorkspaceConfiguration("delete",item); });
  }
  function renderMobileSavedRecipeRows(items,syncState){
    const panel=$("splitsSavedRecipesPanel"), host=$("mobileSavedRecipesList"), search=$("mobileSavedRecipesSearch");
    if(!panel || !host) return;
    wireMobileSavedRecipeActions(items);
    panel.setAttribute("aria-busy",String(!!workspaceConfigurationRefreshInFlight));
    const query=(search?.value ?? splitsSavedRecipesSearch).trim().toLocaleLowerCase();
    splitsSavedRecipesSearch=query;
    const filtered=items
      .filter(item=>!query || item.name.toLocaleLowerCase().includes(query))
      .sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite) || new Date(b.updatedAt||0)-new Date(a.updatedAt||0));
    host.replaceChildren();
    if(!filtered.length){
      const empty=document.createElement("div");
      empty.className="mobileSavedRecipesEmpty";
      empty.textContent=query?"No recipes match this search.":"No saved recipes in this workspace yet.";
      host.appendChild(empty);
      return;
    }
    filtered.forEach(item=>{
      const assigned=Array.isArray(item.payload?.layers)
        ? item.payload.layers.reduce((count,layer)=>count+(Array.isArray(layer?.hoppers)?layer.hoppers.filter(hopper=>typeof hopper?.resin_name==="string"&&hopper.resin_name.trim()).length:0),0)
        : 0;
      const row=document.createElement("article");
      row.className="mobileSavedRecipeRow";
      row.classList.toggle("selected",selectedWorkspaceConfigurationId===item.id);
      row.setAttribute("aria-busy","false");

      const choose=document.createElement("button");
      choose.type="button";
      choose.className="mobileSavedRecipeChoose";
      choose.setAttribute("aria-pressed",String(selectedWorkspaceConfigurationId===item.id));
      choose.innerHTML=`<span class="mobileSavedRecipeName">${item.favorite?'<span class="mobileSavedRecipeFavorite" aria-label="Favorite">★</span> ':""}</span><span class="mobileSavedRecipeMeta"></span>`;
      choose.querySelector(".mobileSavedRecipeName").append(document.createTextNode(item.name));
      choose.querySelector(".mobileSavedRecipeMeta").textContent=`${item.payload?.line_type || "?"} layers · ${assigned} assigned · ${item.updatedAt?new Date(item.updatedAt).toLocaleDateString():"date unknown"}`;
      choose.addEventListener("click",()=>{
        selectedWorkspaceConfigurationId=item.id;
        renderWorkspaceConfigurations(syncState);
      });

      // A row is now purely a selection target - Load / Update / Rename /
      // Duplicate / Delete all live in the one #mobileSavedRecipesActions
      // row above the list (wireMobileSavedRecipeActions), so a long list is
      // a column of names rather than a column of button clusters.
      row.append(choose);
      host.appendChild(row);
    });
  }
  function renderMobileWeightProfileRows(items,syncState){
    const sheet=$("mobileWeightProfilesSheet"), host=$("mobileWeightProfilesList"), search=$("mobileWeightProfilesSearch");
    if(!sheet || !host) return;
    sheet.setAttribute("aria-busy",String(!!workspaceConfigurationRefreshInFlight));
    const query=(search?.value ?? mobileWeightProfilesSearch).trim().toLocaleLowerCase();
    mobileWeightProfilesSearch=query;
    const filtered=items.filter(item=>!query || item.name.toLocaleLowerCase().includes(query))
      .sort((a,b)=>new Date(b.updatedAt||0)-new Date(a.updatedAt||0));
    host.replaceChildren();
    if(!filtered.length){
      const empty=document.createElement("div");
      empty.className="mobileSavedRecipesEmpty";
      empty.textContent=query?"No profiles match this search.":"No receiver weight profiles in this workspace yet.";
      host.appendChild(empty);
      return;
    }
    filtered.forEach(item=>{
      const count=Array.isArray(item.payload?.layers)
        ? item.payload.layers.reduce((total,layer)=>total+(Array.isArray(layer?.receiver_weights_lb)?layer.receiver_weights_lb.length:0),0)
        : 0;
      const row=document.createElement("article");
      row.className="mobileSavedRecipeRow";
      row.classList.toggle("selected",selectedWorkspaceConfigurationId===item.id);
      const choose=document.createElement("button");
      choose.type="button";
      choose.className="mobileSavedRecipeChoose";
      choose.setAttribute("aria-pressed",String(selectedWorkspaceConfigurationId===item.id));
      choose.innerHTML='<span class="mobileSavedRecipeName"></span><span class="mobileSavedRecipeMeta"></span>';
      choose.querySelector(".mobileSavedRecipeName").textContent=item.name;
      choose.querySelector(".mobileSavedRecipeMeta").textContent=`${item.payload?.line_type || "?"} layers · ${count} receiver weights · ${item.updatedAt?new Date(item.updatedAt).toLocaleDateString():"date unknown"}`;
      choose.addEventListener("click",()=>{ selectedWorkspaceConfigurationId=item.id; renderWorkspaceConfigurations(syncState); });
      const load=document.createElement("button");
      load.type="button";
      load.className="mobileSavedRecipeLoad";
      load.textContent="Load";
      load.setAttribute("aria-label",`Load ${item.name}`);
      load.addEventListener("click",()=>{
        selectedWorkspaceConfigurationId=item.id;
        sheet.close("load");
        mobileWeightProfilesOpen=false;
        previewWorkspaceConfiguration(item);
      });
      const overflow=document.createElement("details");
      overflow.className="mobileSavedRecipeOverflow";
      overflow.addEventListener("toggle",()=>sheet.classList.toggle("profileMenuOpen",overflow.open));
      const overflowSummary=document.createElement("summary");
      overflowSummary.setAttribute("aria-label",`More actions for ${item.name}`);
      overflowSummary.textContent="⋯";
      const menu=document.createElement("div");
      menu.className="mobileSavedRecipeMenu";
      const action=(label,handler,className="")=>{
        const button=document.createElement("button");
        button.type="button";
        button.textContent=label;
        if(className) button.className=className;
        button.addEventListener("click",async()=>{ overflow.open=false; await handler(); });
        menu.appendChild(button);
      };
      action("Update",()=>openWorkspaceConfigurationDialog("update",item));
      action("Rename",()=>openWorkspaceConfigurationDialog("rename",item));
      action("Duplicate",()=>openWorkspaceConfigurationDialog("duplicate",item));
      action("Delete",()=>{ if(confirm(`Delete shared configuration “${item.name}”?`)) return mutateWorkspaceConfiguration("delete",item); },"danger");
      overflow.append(overflowSummary,menu);
      row.append(choose,load,overflow);
      host.appendChild(row);
    });
  }
  function ensureMobileWeightProfilesSheet(trigger){
    let sheet=$("mobileWeightProfilesSheet");
    if(sheet) return sheet;
    sheet=document.createElement("dialog");
    sheet.id="mobileWeightProfilesSheet";
    sheet.className="mobileSavedRecipesSheet mobileWeightProfilesSheet";
    sheet.setAttribute("aria-labelledby","mobileWeightProfilesTitle");
    sheet.tabIndex=-1;
    sheet.innerHTML=`
      <button type="button" class="mobileSavedRecipesGrabber" aria-label="Close receiver weight profiles"></button>
      <header class="mobileSavedRecipesHeader"><div><strong id="mobileWeightProfilesTitle">Receiver weight profiles</strong><small>Shared with this RT Sync workspace</small></div></header>
      <div class="mobileSavedRecipesTools"><label><span class="srOnly">Search receiver weight profiles</span><input id="mobileWeightProfilesSearch" type="search" placeholder="Search profiles" autocomplete="off" /></label><button id="mobileWeightProfilesSave" class="secondary" type="button">Save current weights</button></div>
      <div id="mobileWeightProfilesStatus" class="mobileSavedRecipesStatus" role="status" hidden></div>
      <div id="mobileWeightProfilesList" class="mobileSavedRecipesList"></div>`;
    document.body.appendChild(sheet);
    sheet.querySelector("#mobileWeightProfilesSearch").value=mobileWeightProfilesSearch;
    sheet.querySelector("#mobileWeightProfilesSearch").addEventListener("input",event=>{
      mobileWeightProfilesSearch=event.target.value;
      renderSetupWeightProfiles(lineSync?.getState?.()||{});
    });
    sheet.querySelector("#mobileWeightProfilesSave").addEventListener("click",()=>{
      sheet.close("save");
      mobileWeightProfilesOpen=false;
      openWorkspaceConfigurationDialog("save-profile");
    });
    const close=()=>sheet.close("close");
    sheet.querySelector(".mobileSavedRecipesGrabber").addEventListener("click",close);
    sheet.addEventListener("click",event=>{
      if(event.target!==sheet) return;
      const rect=sheet.getBoundingClientRect();
      if(event.clientY<rect.top || event.clientX<rect.left || event.clientX>rect.right) close();
    });
    sheet.addEventListener("close",()=>{
      mobileWeightProfilesOpen=false;
      trigger?.setAttribute("aria-expanded","false");
      if(sheet.returnValue!=="save" && sheet.returnValue!=="load" && trigger?.isConnected) trigger.focus();
    });
    return sheet;
  }
  // Recipe Setup's own copy of the shared recipe list - an independent
  // surface reading the same service/cache, not the only one (Setup has its
  // own Receiver Weight Profiles list the same way). Only recipes, not
  // receiver weight profiles - Recipe Setup doesn't concern itself with
  // equipment weights. Rebuilt fresh by renderSplitsArea() on every render, so this
  // always re-populates it with current data rather than leaving it blank
  // until some unrelated RT Sync event happens to fire next.
  // The panel's own Load/Update/(rename, duplicate, favorite, delete) act
  // on whichever recipe is currently selected (selectedWorkspaceConfigurationId,
  // the same selection the list rows themselves set on click) rather than
  // each row carrying its own action buttons - a consolidated bar instead
  // of one per row. Wired fresh on every call since the buttons are static
  // elements built once by renderSplitsArea() but this function runs far
  // more often (any selection change, cache update, etc.) without a full
  // rebuild - .onclick assignment (not addEventListener) so re-wiring never
  // stacks duplicate handlers across repeated calls.
  function wireSplitsSavedRecipesActions(items){
    const loadBtn=$("splitsLoadRecipe"), updateBtn=$("splitsUpdateRecipe"), overflow=$("splitsRecipeOverflow");
    const overflowSummary=overflow?.querySelector("summary");
    const renameBtn=$("splitsRenameRecipe"), duplicateBtn=$("splitsDuplicateRecipe"), favoriteBtn=$("splitsFavoriteRecipe"), deleteBtn=$("splitsDeleteRecipe");
    const selectedItem = items.find(item=>item.id===selectedWorkspaceConfigurationId) || null;
    if(loadBtn) loadBtn.disabled = !selectedItem;
    if(updateBtn) updateBtn.disabled = !selectedItem;
    // <details>/<summary> has no native disabled state - stays visible
    // (matching Load/Update, which are visible-but-disabled rather than
    // hidden) and a click-time guard blocks it from opening instead.
    if(overflow){
      overflow.classList.toggle("overflow-disabled", !selectedItem);
      if(!selectedItem) overflow.open = false;
    }
    if(overflowSummary) overflowSummary.onclick = event=>{ if(!selectedItem) event.preventDefault(); };
    if(favoriteBtn) favoriteBtn.textContent = selectedItem?.favorite ? "Unfavorite" : "Favorite";
    if(loadBtn) loadBtn.onclick = ()=>{ if(selectedItem) previewWorkspaceConfiguration(selectedItem); };
    if(updateBtn) updateBtn.onclick = ()=>{ if(selectedItem) openWorkspaceConfigurationDialog("update",selectedItem); };
    if(renameBtn) renameBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem) openWorkspaceConfigurationDialog("rename",selectedItem); };
    if(duplicateBtn) duplicateBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem) openWorkspaceConfigurationDialog("duplicate",selectedItem); };
    if(favoriteBtn) favoriteBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem) mutateWorkspaceConfiguration("favorite",selectedItem,!selectedItem.favorite); };
    if(deleteBtn) deleteBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem && confirm(`Delete shared configuration “${selectedItem.name}”?`)) mutateWorkspaceConfiguration("delete",selectedItem); };
  }
  function renderSplitsSavedRecipes(syncState){
    const host=$("splitsSavedRecipesList");
    if(!host) return;
    const status=$("splitsSavedRecipesStatus");
    const mobileStatus=$("mobileSavedRecipesStatus");
    const setStatus=message=>{ [status,mobileStatus].forEach(element=>{if(element){element.textContent=message||"";element.hidden=!message;}}); };
    const workspaceId=syncState?.selectedWorkspaceId || "";
    if(!workspaceId){ host.replaceChildren(); setStatus("Connect to an RT Sync workspace to view shared recipes."); wireSplitsSavedRecipesActions([]); renderMobileSavedRecipeRows([],syncState); return; }
    if(!workspaceConfigurations){ host.replaceChildren(); setStatus("Shared configurations service is unavailable."); wireSplitsSavedRecipesActions([]); renderMobileSavedRecipeRows([],syncState); return; }
    setStatus("");
    const items=workspaceConfigurations.listRecipes(workspaceId).items;
    wireSplitsSavedRecipesActions(items);
    renderConfigurationList(host,items,"recipe",syncState,{ showRowActions:false });
    renderMobileSavedRecipeRows(items,syncState);
  }
  // Setup panel's own copy of the shared receiver weight profile list (Line
  // Configurations keeps the original). Same consolidated action-bar
  // pattern as Recipe Setup's Saved Recipes, minus the favorite toggle -
  // only recipes support favoriting. Unlike Saved Recipes' buttons, these
  // live in static index.html markup (not rebuilt per render), but still
  // need re-wiring on every call since which item they act on changes
  // with the selection - .onclick assignment keeps that idempotent.
  function wireSetupWeightProfileActions(items){
    const loadBtn=$("setupLoadWeightProfile"), updateBtn=$("setupUpdateWeightProfile"), overflow=$("setupWeightProfileOverflow");
    const overflowSummary=overflow?.querySelector("summary");
    const renameBtn=$("setupRenameWeightProfile"), duplicateBtn=$("setupDuplicateWeightProfile"), deleteBtn=$("setupDeleteWeightProfile");
    const selectedItem = items.find(item=>item.id===selectedWorkspaceConfigurationId) || null;
    if(loadBtn) loadBtn.disabled = !selectedItem;
    if(updateBtn) updateBtn.disabled = !selectedItem;
    if(overflow){
      overflow.classList.toggle("overflow-disabled", !selectedItem);
      if(!selectedItem) overflow.open = false;
    }
    if(overflowSummary) overflowSummary.onclick = event=>{ if(!selectedItem) event.preventDefault(); };
    if(loadBtn) loadBtn.onclick = ()=>{ if(selectedItem) previewWorkspaceConfiguration(selectedItem); };
    if(updateBtn) updateBtn.onclick = ()=>{ if(selectedItem) openWorkspaceConfigurationDialog("update",selectedItem); };
    if(renameBtn) renameBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem) openWorkspaceConfigurationDialog("rename",selectedItem); };
    if(duplicateBtn) duplicateBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem) openWorkspaceConfigurationDialog("duplicate",selectedItem); };
    if(deleteBtn) deleteBtn.onclick = ()=>{ if(overflow) overflow.open=false; if(selectedItem && confirm(`Delete shared configuration “${selectedItem.name}”?`)) mutateWorkspaceConfiguration("delete",selectedItem); };
  }
  function renderSetupWeightProfiles(syncState){
    const host=$("setupWeightProfilesList");
    if(!host) return;
    const status=$("setupWeightProfilesStatus"), mobileStatus=$("mobileWeightProfilesStatus");
    const setStatus=message=>{ [status,mobileStatus].forEach(element=>{ if(element){ element.textContent=message||""; element.hidden=!message; } }); };
    const workspaceId=syncState?.selectedWorkspaceId || "";
    if(!workspaceId){ host.replaceChildren(); setStatus("Connect to an RT Sync workspace to view shared weight profiles."); wireSetupWeightProfileActions([]); renderMobileWeightProfileRows([],syncState); return; }
    if(!workspaceConfigurations){ host.replaceChildren(); setStatus("Shared configurations service is unavailable."); wireSetupWeightProfileActions([]); renderMobileWeightProfileRows([],syncState); return; }
    setStatus("");
    const items=workspaceConfigurations.listReceiverWeightProfiles(workspaceId).items;
    wireSetupWeightProfileActions(items);
    renderConfigurationList(host,items,"profile",syncState,{ showRowActions:false });
    renderMobileWeightProfileRows(items,syncState);
  }
  /* Recipe Book preview.
   *
   * One pane serves both sections: whichever configuration is selected -
   * recipe or weight profile - is drawn here in the same transposed shape the
   * live grid uses (layers down, hopper positions across), read-only. Loading
   * a shared configuration overwrites operator state, so the point is to see
   * exactly what is about to land before confirming it, rather than reading a
   * paragraph that describes it.
   *
   * Deliberately its own small builder rather than a second call into
   * renderSplitsArea: that renderer wires editing, selection, tracking,
   * autocomplete, rearrangement and RT Sync mutation into every cell against
   * live state.layers. A preview must touch none of that - it reads a stored
   * payload and produces nothing but markup.
   */
  function renderWorkspaceConfigurationPreview(syncState){
    const host=$("splitsConfigurationPreview");
    if(!host) return;
    host.replaceChildren();
    const workspaceId=syncState?.selectedWorkspaceId || "";
    // It lives in #splitsArea beside the panel, so it has to stand down on
    // the pages that area gives to the grid instead.
    if(!isSavedRecipesPage() || !workspaceId || !workspaceConfigurations){ host.hidden=true; return; }
    host.hidden=false;
    const items=[
      ...workspaceConfigurations.listRecipes(workspaceId).items,
      ...workspaceConfigurations.listReceiverWeightProfiles(workspaceId).items
    ];
    const item=items.find(entry=>entry.id===selectedWorkspaceConfigurationId) || null;
    if(!item){
      const empty=document.createElement("div");
      empty.className="configPreviewEmpty";
      empty.textContent=items.length
        ? "Select a saved recipe or weight profile to preview it here."
        : "Nothing saved to this workspace yet.";
      host.append(empty);
      return;
    }

    // fmtTrim lives in the inner render scope, out of reach here - this
    // preview only ever formats stored payload numbers, so a local trim is
    // both sufficient and one less cross-scope dependency.
    const trim=value=>Number.isFinite(value) ? String(Math.round(value*100)/100) : "";
    const recipe=item.type==="recipe";
    const layers=Array.isArray(item.payload?.layers) ? item.payload.layers : [];
    const hopperCount=layers.reduce((most,layer)=>Math.max(most, Array.isArray(layer?.hoppers) ? layer.hoppers.length : (Array.isArray(layer?.receiver_weights_lb) ? layer.receiver_weights_lb.length : 0)), 0) || 6;

    const header=document.createElement("div");
    header.className="configPreviewHeader";
    const title=document.createElement("strong");
    if(item.favorite){
      const star=document.createElement("span");
      star.className="workspaceConfigurationFavorite";
      star.setAttribute("aria-label","Favorite recipe");
      star.textContent="\u2605";
      title.append(star," ");
    }
    title.append(item.name);
    const meta=document.createElement("small");
    meta.textContent=`${recipe ? "Recipe" : "Weight profile"} \u00b7 ${item.payload?.line_type} Layer \u00b7 Updated ${item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : "unknown"}`;
    header.append(title,meta);
    host.append(header);

    // A line locked to a different layer count is the one case where loading
    // is refused outright (see applyRecipeToActivePage / applyReceiverWeightProfile).
    // Saying so here means the operator finds out before the dialog, not after.
    const required=derivedRequiredLayerCount(syncState);
    const payloadLayers=Number(item.payload?.line_type);
    const mismatch=recipe
      ? (required !== null && payloadLayers !== required)
      : payloadLayers !== Number(state.lineType);
    if(mismatch){
      const notice=document.createElement("p");
      notice.className="configPreviewNotice";
      notice.textContent=recipe
        ? `This recipe is set up for ${payloadLayers} layers, but this line runs ${required}. Loading it into Current will be refused; loading into Next keeps only the layers this line has.`
        : `This profile is set up for ${payloadLayers} layers, but this line runs ${state.lineType}. It cannot be loaded here.`;
      host.append(notice);
    }

    const scroll=document.createElement("div");
    scroll.className="configPreviewScroll";
    const table=document.createElement("table");
    table.className="configPreviewTable";
    table.setAttribute("aria-label",`${item.name} preview`);

    const thead=document.createElement("thead");
    const headRow=document.createElement("tr");
    const corner=document.createElement("th");
    corner.scope="col";
    corner.textContent="Layer";
    headRow.append(corner);
    for(let hi=0;hi<hopperCount;hi++){
      const th=document.createElement("th");
      th.scope="col";
      th.textContent=window.PolynLineIdentity?.hopperPositionLabel(hi, syncState) || String(hi+1);
      headRow.append(th);
    }
    thead.append(headRow);
    table.append(thead);

    const tbody=document.createElement("tbody");
    layers.forEach(layer=>{
      const tr=document.createElement("tr");
      const rowHeader=document.createElement("th");
      rowHeader.scope="row";
      const name=document.createElement("b");
      name.textContent=layer?.name || "?";
      rowHeader.append(name);
      if(recipe && Number.isFinite(Number(layer?.layer_pct))){
        const pct=document.createElement("span");
        pct.textContent=`${trim(Number(layer.layer_pct))}%`;
        rowHeader.append(pct);
      }
      tr.append(rowHeader);
      for(let hi=0;hi<hopperCount;hi++){
        const td=document.createElement("td");
        if(recipe){
          const hopper=layer?.hoppers?.[hi];
          const resin=typeof hopper?.resin_name==="string" ? hopper.resin_name.trim() : "";
          const value=Number(hopper?.pct);
          if(!resin && !(value>0)){
            td.className="configPreviewEmptyCell";
            td.textContent="\u2014";
          }else{
            const code=document.createElement("b");
            code.textContent=resin || "\u2014";
            const amount=document.createElement("span");
            amount.textContent=Number.isFinite(value) ? `${trim(value)}%` : "";
            td.append(code,amount);
          }
        }else{
          const weight=Number(layer?.receiver_weights_lb?.[hi]);
          if(!Number.isFinite(weight) || weight<=0){
            td.className="configPreviewEmptyCell";
            td.textContent="\u2014";
          }else{
            const amount=document.createElement("b");
            amount.textContent=trim(weight);
            const unit=document.createElement("span");
            unit.textContent="lb";
            td.append(amount,unit);
          }
        }
        tr.append(td);
      }
      tbody.append(tr);
    });
    table.append(tbody);
    scroll.append(table);
    host.append(scroll);

    const foot=document.createElement("p");
    foot.className="configPreviewFoot";
    foot.textContent=recipe
      ? "Preview only \u2014 nothing changes until you choose Load."
      : "Preview only \u2014 loading this changes receiver hopper weights and nothing else.";
    host.append(foot);
  }

  function renderWorkspaceConfigurations(syncState){
    renderSplitsSavedRecipes(syncState);
    renderSetupWeightProfiles(syncState);
    renderWorkspaceConfigurationPreview(syncState);
    // workspaceConfigurationWorkspaceId is load-bearing for every save/
    // update/rename/duplicate/delete/favorite action from *both* remaining
    // surfaces (Recipe Setup's Saved Recipes panel, Line Setup's Receiver
    // Weight Profiles panel) - it must be kept in sync unconditionally,
    // before the old Line Configurations panel's now-permanently-missing
    // elements (workspaceProfilesList/workspaceRecipesList, removed from
    // index.html) can short-circuit the rest of this function.
    const workspaceId=syncState?.selectedWorkspaceId || "";
    if(!workspaceId){ workspaceConfigurationWorkspaceId=""; selectedWorkspaceConfigurationId=""; }
    else workspaceConfigurationWorkspaceId=workspaceId;
    const profiles=$("workspaceProfilesList"), recipes=$("workspaceRecipesList"), refresh=$("workspaceConfigurationsRefresh"), workspaceLabel=$("workspaceConfigurationsWorkspace");
    if(!profiles || !recipes) return;
    if(refresh) refresh.disabled=!workspaceId || workspaceConfigurationRefreshInFlight;
    if(!workspaceId){ if(workspaceLabel) workspaceLabel.hidden=true; workspaceConfigurationStatus("Connect to an RT Sync workspace to view shared weight profiles and recipes."); profiles.replaceChildren(); recipes.replaceChildren(); return; }
    if(workspaceLabel){ workspaceLabel.hidden=false; workspaceLabel.textContent=`${syncState.selectedWorkspace?.name || "Connected workspace"} · RT Sync workspace`; }
    if(!workspaceConfigurations){ workspaceConfigurationStatus("Shared configurations service is unavailable."); profiles.replaceChildren(); recipes.replaceChildren(); return; }
    renderConfigurationList(profiles,workspaceConfigurations.listReceiverWeightProfiles(workspaceId).items,"profile",syncState);
    renderConfigurationList(recipes,workspaceConfigurations.listRecipes(workspaceId).items,"recipe",syncState);
    workspaceConfigurationStatus("");
  }
  async function refreshWorkspaceConfigurations(){
    const workspaceId=lineSync?.getState?.().selectedWorkspaceId || "";
    if(!workspaceId || !workspaceConfigurations || workspaceConfigurationRefreshInFlight) return;
    workspaceConfigurationRefreshInFlight=true; workspaceConfigurationStatus("Refreshing shared configurations…"); renderWorkspaceConfigurations(lineSync.getState());
    stationRecipesHandle?.publish();
    stationWeightProfilesHandle?.publish();
    const result=await workspaceConfigurations.refresh(workspaceId);
    workspaceConfigurationRefreshInFlight=false;
    stationRecipesHandle?.publish();
    stationWeightProfilesHandle?.publish();
    if(workspaceId !== lineSync?.getState?.().selectedWorkspaceId) return;
    renderWorkspaceConfigurations(lineSync.getState());
    if(!result.ok) workspaceConfigurationStatus(result.cache?.cachedAt ? "Refresh failed; showing cached shared configurations." : "Shared configurations are unavailable right now.");
  }
  function previewWorkspaceConfiguration(item){
    const dialog=$("workspaceConfigurationLoadDialog"), details=$("workspaceConfigurationLoadDetails"), loadCurrent=$("workspaceConfigurationLoadCurrent"), confirm=$("workspaceConfigurationConfirmLoad"); if(!dialog?.showModal) return;
    const recipe=item.type==="recipe";
    const lineChange=recipe && Number(item.payload.line_type)!==Number(state.lineType)?` This recipe changes the line type from ${state.lineType} to ${item.payload.line_type}.`:"";
    const nextLineNote=recipe && Number(item.payload.line_type)!==Number(state.lineType)
      ? ` The planned recipe follows this line's ${state.lineType}-layer structure, so any layer beyond that is not carried over.`
      : "";
    details.textContent=recipe
      ? `${item.name}. Choose where to load this recipe. Load into Current: This will change line type, hopper naming mode, percentages, and resin assignments.${lineChange} Load into Next replaces only the planned Next Recipe.${nextLineNote} Receiver weights, tracking, pump-off state, timeline/runtime state, workspace, RT Sync identity, and appearance preferences are not changed.`
      : `${item.name}. This will change receiver hopper weights only. It will not change line type, layer percentages, resin assignments, hopper blend percentages, tracking, pump-off state, timeline/runtime state, workspace, or RT Sync state.`;
    loadCurrent.hidden=!recipe;
    confirm.textContent=recipe?"Load into Next":"Load Weights";
    confirm.value=recipe?"load-next":"load";
    dialog.addEventListener("close",()=>{
      if(recipe && dialog.returnValue==="load-current") applyWorkspaceConfiguration(item,"current");
      else if(recipe && dialog.returnValue==="load-next") applyWorkspaceConfiguration(item,"next");
      else if(!recipe && dialog.returnValue==="load") applyWorkspaceConfiguration(item);
    },{once:true});
    dialog.showModal();
  }
  function applyWorkspaceConfiguration(item,destination=null){
    if(item.type==="recipe"){
      const result=applyRecipeToActivePage(item.payload,{kind:"load-workspace-configuration",destination});
      workspaceConfigurationStatus(result.ok ? `Recipe loaded into ${recipePageLabel(destination)}.` : (result.message || "This shared configuration could not be loaded."));
      // Said back to whoever asked (Station's Recipe Book): whether the
      // load took, and why not. The floor UI's dialog ignores it.
      return result;
    }
    const result=window.PolynWorkspaceConfigurationPayloads?.applyReceiverWeightProfile(state,item.payload);
    if(!result?.ok){ const message=result?.errors?.[0] || "This shared configuration could not be loaded."; workspaceConfigurationStatus(message); return { ok:false, message }; }
    renderWeightsArea(); renderSplitsArea(); validateAndCompute(); saveSession(); notifyActiveJobMutation({immediate:true,kind:"load-workspace-configuration"});
    workspaceConfigurationStatus("Receiver Weight Profile loaded successfully.");
    return { ok:true };
  }

  /* One destination-aware entry point for every recipe-definition apply.
   * Recipe Book passes an explicit Current/Next choice; Scan Recipe omits it
   * and continues to target the Current or Next page being viewed.
   *
   * Current keeps the established behaviour exactly: applyRecipePayload, then
   * render / validate / save / notify. Next writes the plan instead, and
   * deliberately does not validate or notify - a plan is not the running job,
   * and publishing it would mean an active-job write for something the line is
   * not running.
   *
   * lotByResin (optional) is a resin-code -> scanned lot number map - present
   * only when a Heat Sheet scan produced one, absent (undefined) for Saved
   * Recipe Book and every other source type. It is re-keyed and stored as a full
   * replacement, on the same page the recipe itself lands on, matching the
   * recipe: whatever is now on this page is what its lot map describes. */
  function applyRecipeToActivePage(payload,{kind,lotByResin,destination}={}){
    const intoNext=destination ? destination==="next" : isNextRecipePage();
    if(!intoNext){
      // applyRecipePayload writes state.lineType straight from the payload,
      // which would silently override the layer count this line is locked to
      // (see applyLayerCountLock). A scanned sheet is the likeliest source of
      // a wrong one - handwriting, a sheet from the wrong line - and the
      // resulting disagreement is not harmless: renderLineSync would keep
      // trying to enforce the line's real layer count against a recipe that
      // keeps asserting a different one. Refuse the load instead, and say
      // why; the operator's current recipe is left exactly as it was.
      const required=derivedRequiredLayerCount();
      if(required!==null && Number(payload?.line_type)!==required){
        return { ok:false, message:`This recipe is set up for ${payload?.line_type} layers, but this line runs ${required}. Nothing was changed.` };
      }
      const result=window.PolynWorkspaceConfigurationPayloads?.applyRecipePayload(state,payload);
      if(!result?.ok) return { ok:false, message:result?.errors?.[0] };
      state.resinLots=rekeyLotMap(lotByResin);
      discardRecipeEditHistory("current");
      syncLineTypeUI();
      renderWeightsArea(); renderSplitsArea(); validateAndCompute(); saveSession();
      notifyActiveJobMutation({immediate:true,kind:kind||"apply-recipe"});
      return { ok:true };
    }
    const stored=window.PolynNextRecipe?.normalize(payload);
    if(!stored) return { ok:false, message:"That recipe could not be read." };
    state.nextRecipe=stored;
    state.nextRecipeLots=rekeyLotMap(lotByResin);
    discardRecipeEditHistory("next");
    // Rebuild the working copy from the plan we just stored rather than the
    // one on screen, or the grid would keep showing the recipe it replaced.
    nextRecipeWorking=null;
    ensureNextRecipeWorking();
    renderSplitsArea();
    saveSession();
    return { ok:true };
  }

  function recipePageLabel(destination=null){ return (destination ? destination==="next" : isNextRecipePage()) ? "Next Recipe" : "Current Recipe"; }
  // "Would applying a scan overwrite something?" - asked of whichever page the
  // scan is about to land on, not always the live recipe.
  function hasNonEmptyRecipe(destination=null){
    if(destination ? destination==="next" : isNextRecipePage()) return !!window.PolynNextRecipe?.isMeaningful(state.nextRecipe);
    return state.layers.some(layer=>layer.hoppers.some(hopper=>hopper.resinName && hopper.resinName.trim()));
  }
  // Applies an already-built recipe payload (see recipe-scan-mapping.js,
  // which the scan UI runs once when a scan arrives and again live as the
  // operator edits the review screen's layer-percentage fields) through the
  // same guarded apply/render/save/notify pathway as loading a shared cloud
  // recipe. Deliberately payload-in, not scan-in - this function doesn't
  // know or care where the payload came from, so review-screen edits are
  // submitted as-is rather than being silently recomputed from the raw scan.
  function applyScannedRecipePayload(payload, lotByResin, destination){
    // Destination-neutral until here: the parser never knows which page it
    // is feeding. A scan started for a named recipe ("current" | "next" -
    // another view's tab, where this app's own page is not on screen) lands
    // there; otherwise on the page the floor UI shows.
    const named = destination==="current" || destination==="next" ? destination : undefined;
    const result = applyRecipeToActivePage(payload, { kind:"apply-recipe-scan", lotByResin, destination: named });
    return result.ok ? { ok:true } : { ok:false, message: result.message || "This scan could not be applied." };
  }
  function openWorkspaceConfigurationDialog(mode,item=null){
    const dialog=$("workspaceConfigurationSaveDialog"), title=$("workspaceConfigurationSaveTitle"), detail=$("workspaceConfigurationSaveDetails"), name=$("workspaceConfigurationName"), confirm=$("workspaceConfigurationSaveConfirm"); if(!dialog?.showModal) return;
    const type=item?.type || (mode==="save-profile" ? "receiver_weight_profile" : "recipe");
    const savingNext=mode==="save-next-recipe";
    workspaceConfigurationPending={mode,item,type};
    title.textContent=mode==="rename"?"Rename shared configuration":mode==="duplicate"?"Duplicate shared configuration":mode==="update"?"Update shared configuration":savingNext?"Save Next Recipe":type==="recipe"?"Save Current Recipe":"Save Current Weights";
    detail.textContent=type==="recipe"?(savingNext?"This will save the planned Next Recipe — line type, layer percentages, resin assignments, and hopper percentages. It will not save receiver weights, tracking, pump-off, timeline, or runtime state.":"This will save line type, layer percentages, resin assignments, and hopper percentages. It will not save receiver weights, tracking, pump-off, timeline, or runtime state."):"This will save receiver hopper weights. It will not save recipe assignments, percentages, or runtime state.";
    name.value=item?.name || ""; confirm.textContent=mode==="rename"?"Rename":mode==="duplicate"?"Duplicate":mode==="update"?"Update":"Save";
    dialog.addEventListener("close",()=>{if(dialog.returnValue==="save") void submitWorkspaceConfigurationDialog();},{once:true}); dialog.showModal(); name.focus();
  }
  async function submitWorkspaceConfigurationDialog(){
    const pending=workspaceConfigurationPending, name=$("workspaceConfigurationName")?.value?.trim() || ""; if(!pending || !name) return;
    if(pending.mode==="rename") return mutateWorkspaceConfiguration("rename",pending.item,name);
    if(pending.mode==="duplicate") return mutateWorkspaceConfiguration("duplicate",pending.item,name);
    if(pending.mode==="update") return mutateWorkspaceConfiguration("update",pending.item);
    const payload=pending.mode==="save-next-recipe"?window.PolynNextRecipe?.fromState(state):pending.type==="recipe"?window.PolynWorkspaceConfigurationPayloads?.createRecipePayload(state):window.PolynWorkspaceConfigurationPayloads?.createReceiverWeightProfile(state);
    if(!payload){ workspaceConfigurationStatus("There is no Next Recipe to save."); return; }
    const result=await workspaceConfigurations?.create(workspaceConfigurationWorkspaceId,pending.type,name,payload);
    if(result?.code==="duplicate_name") return resolveWorkspaceConfigurationDuplicate(pending.type,name,payload,pending.mode);
    finishWorkspaceConfigurationMutation(result,"Configuration saved successfully.");
  }
  function resolveWorkspaceConfigurationDuplicate(type,name,payload,saveMode=type==="recipe"?"save-recipe":"save-profile"){
    const dialog=$("workspaceConfigurationDuplicateDialog"); if(!dialog?.showModal) return; dialog.addEventListener("close",async()=>{if(dialog.returnValue==="choose") openWorkspaceConfigurationDialog(saveMode); if(dialog.returnValue==="update"){const list=type==="recipe"?workspaceConfigurations.listRecipes(workspaceConfigurationWorkspaceId).items:workspaceConfigurations.listReceiverWeightProfiles(workspaceConfigurationWorkspaceId).items; const existing=list.find(item=>item.normalizedName===name.toLocaleLowerCase().replace(/\s+/g," ")); if(existing) finishWorkspaceConfigurationMutation(await workspaceConfigurations.update(workspaceConfigurationWorkspaceId,existing.id,payload),"Configuration updated successfully.");}},{once:true}); dialog.showModal();
  }
  async function mutateWorkspaceConfiguration(action,item,value){
    const service=workspaceConfigurations; if(!service) return;
    const result=action==="update"?await service.update(workspaceConfigurationWorkspaceId,item.id,item.type==="recipe"?window.PolynWorkspaceConfigurationPayloads.createRecipePayload(state):window.PolynWorkspaceConfigurationPayloads.createReceiverWeightProfile(state)):action==="rename"?await service.rename(workspaceConfigurationWorkspaceId,item.id,value):action==="duplicate"?await service.duplicate(workspaceConfigurationWorkspaceId,item.id,value):action==="delete"?await service.delete(workspaceConfigurationWorkspaceId,item.id):await service.setFavorite(workspaceConfigurationWorkspaceId,item.id,value);
    finishWorkspaceConfigurationMutation(result,action==="delete"?"Configuration deleted.":action==="favorite"?"Recipe favorite updated.":action==="rename"?"Configuration renamed.":action==="duplicate"?"Configuration duplicated.":"Configuration updated successfully.");
    return result;
  }
  // Render before setting the success message, not after: renderWorkspaceConfigurations
  // re-derives each panel's own "" (no problem) status as part of its normal
  // render, which would otherwise immediately overwrite "Configuration saved
  // successfully." with nothing the instant it appeared.
  function finishWorkspaceConfigurationMutation(result,message){ if(result?.ok){ renderWorkspaceConfigurations(lineSync?.getState?.()||{}); workspaceConfigurationStatus(message); } else workspaceConfigurationStatus(result?.message || "Shared configuration could not be changed."); }
  let resinCatalogRecords = resinCatalog?.getResins?.() || [];
  let commonResinNames = resinCatalogRecords.map(resin=>resin.resin_code);
  resinCatalog?.subscribe?.(resins=>{
    if (resins.length === resinCatalogRecords.length
        && resins.every((resin,index)=>resin.updated_at === resinCatalogRecords[index]?.updated_at
          && resin.resin_code === resinCatalogRecords[index]?.resin_code)) return;
    resinCatalogRecords = resins;
    commonResinNames = resinCatalogRecords.map(resin=>resin.resin_code);
    validateAndCompute({ sync:false });
    if ($("resinLookupInput")?.value.trim()) updateResinLookup();
  });

  let resinAutocompletePopup = null;
  let resinAutocompleteInput = null;
  let resinAutocompleteOptions = [];
  let resinAutocompleteIndex = -1;
  let resinAutocompletePointerActive = false;

  function hideResinAutocomplete(){
    if (resinAutocompleteInput){
      resinAutocompleteInput.setAttribute("aria-expanded", "false");
      resinAutocompleteInput.removeAttribute("aria-activedescendant");
    }
    if (resinAutocompletePopup) resinAutocompletePopup.hidden = true;
    resinAutocompleteInput = null;
    resinAutocompleteOptions = [];
    resinAutocompleteIndex = -1;
  }

  function ensureResinAutocompletePopup(){
    if (resinAutocompletePopup) return resinAutocompletePopup;
    const popup = document.createElement("div");
    popup.id = "resinAutocomplete";
    popup.className = "resinAutocomplete";
    popup.setAttribute("role", "listbox");
    popup.hidden = true;
    document.body.appendChild(popup);
    resinAutocompletePopup = popup;
    popup.addEventListener("pointerdown", ()=>{
      resinAutocompletePointerActive = true;
    });
    window.addEventListener("pointerup", ()=>{
      setTimeout(()=>{ resinAutocompletePointerActive = false; }, 150);
    });
    window.addEventListener("pointercancel", ()=>{
      resinAutocompletePointerActive = false;
    });
    window.addEventListener("resize", hideResinAutocomplete);
    window.addEventListener("scroll", event=>{
      if (event.target instanceof Node && resinAutocompletePopup?.contains(event.target)) return;
      hideResinAutocomplete();
    }, true);
    return popup;
  }

  function showResinAutocomplete(input){
    const popup = ensureResinAutocompletePopup();
    const query = input.value.trim().toUpperCase();
    const exact = commonResinNames.filter(name=>name.toUpperCase() === query);
    const starts = commonResinNames.filter(name=>{
      const normalized = name.toUpperCase();
      return normalized !== query && normalized.startsWith(query);
    });
    const contains = commonResinNames.filter(name=>{
      const normalized = name.toUpperCase();
      return !normalized.startsWith(query) && normalized.includes(query);
    });
    const matches = [...exact, ...starts, ...contains];
    if (!matches.length){
      hideResinAutocomplete();
      return;
    }

    popup.replaceChildren();
    resinAutocompleteInput = input;
    resinAutocompleteOptions = matches.map((name,index)=>{
      const option = document.createElement("button");
      option.id = `resinAutocompleteOption${index}`;
      option.type = "button";
      option.className = "resinAutocompleteOption";
      option.setAttribute("role", "option");
      option.textContent = name;
      option.addEventListener("pointerdown", event=>event.preventDefault());
      option.addEventListener("click",()=>{
        input.value = name;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        hideResinAutocomplete();
        input.focus();
      });
      popup.appendChild(option);
      return option;
    });
    resinAutocompleteIndex = -1;

    // A dialog opened with showModal() sits in the browser's top layer,
    // which paints above everything in the ordinary DOM - so a popup
    // parented to <body> renders *underneath* the sheet and is invisible
    // and untappable, even though it positioned itself correctly. Hosting
    // it inside the open dialog puts it in the same top-layer subtree.
    const host = input.closest("dialog[open]") || document.body;
    if (popup.parentElement !== host) host.appendChild(popup);

    const rect = input.getBoundingClientRect();
    const width = Math.max(rect.width, 150);
    popup.style.maxHeight = "";

    if (host === document.body){
      popup.style.position = "fixed";
      popup.style.left = `${Math.min(rect.left, window.innerWidth - width - 8)}px`;
      popup.style.top = `${rect.bottom + 4}px`;
    }else{
      // Inside a dialog: absolute, relative to the dialog's own box. The
      // dialog is position:fixed and therefore a positioned ancestor, so
      // this resolves against it whether or not it carries a transform
      // (which would otherwise change what "fixed" is relative to).
      // The sheet is also overflow:hidden, so the popup has to stay inside
      // it - flip above the field when there isn't room below, and cap the
      // height to whatever space that leaves.
      const hostRect = host.getBoundingClientRect();
      const gap = 4;
      const spaceBelow = hostRect.bottom - rect.bottom - gap;
      const spaceAbove = rect.top - hostRect.top - gap;
      const flip = spaceBelow < 120 && spaceAbove > spaceBelow;
      const available = Math.max(72, Math.floor(flip ? spaceAbove : spaceBelow));
      popup.style.position = "absolute";
      popup.style.maxHeight = `${Math.min(220, available)}px`;
      popup.style.left = `${Math.max(0, Math.min(rect.left - hostRect.left, hostRect.width - width - 8))}px`;
      popup.style.top = flip
        ? `${Math.max(0, rect.top - hostRect.top - gap - Math.min(220, available))}px`
        : `${rect.bottom - hostRect.top + gap}px`;
    }
    popup.style.width = `${width}px`;
    popup.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function setActiveResinOption(index){
    if (!resinAutocompleteOptions.length) return;
    resinAutocompleteIndex = (index + resinAutocompleteOptions.length) % resinAutocompleteOptions.length;
    resinAutocompleteOptions.forEach((option,optionIndex)=>{
      const active = optionIndex === resinAutocompleteIndex;
      option.classList.toggle("active", active);
      option.setAttribute("aria-selected", String(active));
    });
    const active = resinAutocompleteOptions[resinAutocompleteIndex];
    resinAutocompleteInput?.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  }

  function attachResinAutocomplete(input){
    if (!input || input.dataset.resinAutocomplete === "true") return;
    input.dataset.resinAutocomplete = "true";
    input.autocomplete = "off";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", "resinAutocomplete");
    input.setAttribute("aria-expanded", "false");
    input.addEventListener("focus",()=>showResinAutocomplete(input));
    input.addEventListener("input",()=>showResinAutocomplete(input));
    input.addEventListener("blur",()=>setTimeout(()=>{
      if (!resinAutocompletePointerActive && document.activeElement !== resinAutocompletePopup){
        hideResinAutocomplete();
      }
    }, 100));
    input.addEventListener("keydown",event=>{
      if (event.key === "Escape"){
        hideResinAutocomplete();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter") return;
      if (!resinAutocompletePopup || resinAutocompletePopup.hidden){
        if (event.key === "Enter") return;
        showResinAutocomplete(input);
      }
      if (!resinAutocompleteOptions.length) return;
      if (event.key === "Enter"){
        if (resinAutocompleteIndex < 0) return;
        event.preventDefault();
        resinAutocompleteOptions[resinAutocompleteIndex].click();
        return;
      }
      event.preventDefault();
      setActiveResinOption(resinAutocompleteIndex + (event.key === "ArrowDown" ? 1 : -1));
    });
  }

  /* ============================
   * Attention center facts
   * ============================
   * Facts only. Every value below is written by the code that already
   * computes it for the application's own validation and status rendering -
   * validateAndCompute, updateCollapsedSummaries, effectiveHopperWeight and
   * cloud-sync's own status machine. PolynAttentionCenter normalizes them
   * into notification entries; nothing here re-derives a rule, so the bell
   * can never disagree with the contextual validation beside the field. */
  const attentionFacts = {
    setup: { lineRateSet: true, hopperWeightsUnset: false, missingTrackedWeightCount: 0 },
    recipe: { layerTotalPct: 100, layerTotalValid: true, invalidLayers: [] },
    // The planned recipe. `planned` is PolynNextRecipe.isMeaningful - a plan
    // nobody has started raises nothing, so this stays silent for operators
    // who never use the Next page.
    nextRecipe: { planned: false, layerTotalPct: 100, layerTotalValid: true, invalidLayers: [] },
    timeline: { trackedCount: 0 },
    sync: { enabled: false, connected: false, status: "Local only", pendingCount: 0, message: "", oldestPendingAt: "" },
    storage: []
  };
  // Installed by setupAttentionCenter() during init - the notification UI
  // needs setWorkspacePanel and the footer-sheet machinery, which live in
  // the init scope, so the renderer is registered rather than the whole of
  // that scope being hoisted out (or exposed globally) to reach it.
  let renderAttentionCenter = null;
  // Also installed by init. The planned recipe's live value is the working
  // copy inside the Recipe editor's scope, which only becomes
  // state.nextRecipe on save - reading the durable payload from here would
  // leave the bell one keystroke behind the operator.
  let readNextRecipeFacts = null;
  function publishAttention(){ renderAttentionCenter?.(attentionFacts); }

  // A local-storage write failure is a transient event, not live state, so
  // the attention center ages it out (see PolynAttentionCenter's TTL) rather
  // than pinning it forever. Recorded before showStorageWarning's
  // already-shown guard so a second distinct failure still reaches the bell.
  function recordAttentionStorageError(message){
    const detail = String(message || "").trim();
    if (!detail) return;
    attentionFacts.storage = attentionFacts.storage
      .filter(item=>item.message !== detail)
      .concat({ message: detail, at: Date.now() })
      .slice(-5);
    publishAttention();
  }

  function showStorageWarning(message){
    recordAttentionStorageError(message);
    const host = $("statusBox") || document.body;
    if (document.getElementById("storageWarning")) return;
    const warning = document.createElement("div");
    warning.id = "storageWarning";
    warning.className = "status bad";
    warning.setAttribute("role", "alert");
    warning.textContent = message;
    host.appendChild(warning);
  }

  function acceptNumericInput(el, options, onValid){
    const result = validation.validateNumber(el.value, options);
    el.setCustomValidity(result.valid ? "" : result.message);
    el.setAttribute("aria-invalid", String(!result.valid));
    el.title = result.valid ? "" : result.message;
    if (!result.valid) return false;
    onValid(result.value);
    return true;
  }

  /* ============================
   * Custom toggles
   * ============================ */

  function hopperBadgeLabel(layerName, hi){
    return window.PolynLineIdentity?.hopperBadgeLabel(layerName, hi, lineSync?.getState?.()) || `${layerName}${hi + 1}`;
  }

  function syncToggleUI(id, on){
    const el = $(id);
    if (!el) return;
    el.classList.toggle("on", !!on);
    // Toggle buttons expose state through aria-pressed; the remaining
    // role="switch" controls still use aria-checked.
    if (el.hasAttribute("aria-pressed")) el.setAttribute("aria-pressed", String(!!on));
    else el.setAttribute("aria-checked", String(!!on));
    document.querySelectorAll(`[data-toggle-state-for="${id}"]`).forEach(status=>{
      status.textContent = on ? "Enabled" : "Disabled";
      status.dataset.state = on ? "on" : "off";
    });
  }

  let renderedHopperNamingMode = "";
  // Smart Hoppers availability (geometryMode) can flip - a workspace
  // connecting/disconnecting, or resolving to a different identified line -
  // without ever changing hopper naming mode, which is a Line-9-only
  // special case. Tracked alongside it so that transition still re-renders
  // the weights area instead of leaving it stuck on whatever it showed the
  // last time naming mode happened to change (e.g. "Join a workspace to
  // enable Smart Hoppers" persisting after the workspace connects).
  let renderedSmartHopperGeometryMode = null;

  function derivedHopperNamingMode(syncState = lineSync?.getState?.()){
    return window.PolynLineIdentity?.hopperNamingMode(syncState) || "standard";
  }

  function syncDerivedHopperNaming(syncState, { rerender = true } = {}){
    const next = derivedHopperNamingMode(syncState);
    const nextGeometryMode = window.PolynLineIdentity?.getSmartHopperGeometryModeForSync(syncState) ?? null;
    const changed = renderedHopperNamingMode !== next || renderedSmartHopperGeometryMode !== nextGeometryMode;
    renderedHopperNamingMode = next;
    renderedSmartHopperGeometryMode = nextGeometryMode;
    document.body.dataset.hopperNaming = next;
    if (changed && rerender && state.layers.length && $("weightsArea") && $("splitsArea")){
      renderWeightsArea();
      renderSplitsArea();
      updateLayerMetaDisplays();
      validateAndCompute({ sync:false });
    }
    return changed;
  }

  const LINE_TYPES = [1, 3, 5];

  // null while the operator may choose freely; the required layer count while
  // linked to a recognized RT Sync line. The authoritative guard against
  // manual selection - hidden/disabled tiles are the visual and assistive
  // layer over it, not the rule.
  let lockedLayerCount = null;

  function syncLineTypeUI(){
    // Every layer-count transition and every RT Sync lock pass routes through
    // here, so the Overview stays current without a second set of hooks.
    renderLineOverview();
    const group = $("lineTypeToggle");
    if (!group) return;
    const locked = lockedLayerCount !== null;
    const current = LINE_TYPES.includes(Number(state.lineType)) ? Number(state.lineType) : 3;
    group.querySelectorAll("[data-line-type]").forEach(button=>{
      const selected = Number(button.dataset.lineType) === current;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-checked", String(selected));
      button.disabled = locked;
      button.tabIndex = selected && !locked ? 0 : -1;
    });
  }

  // The single layer-count transition. Both the manual tiles and the
  // automatic RT Sync enforcement go through here, so recalculation,
  // rendering, recipe/percentage handling and the active-job mutation stay
  // identical either way. Returns whether the layer count actually changed.
  function applyLineTypeChange(value, { confirmDataLoss = true } = {}){
    const nextType = LINE_TYPES.includes(Number(value)) ? Number(value) : 3;
    if (nextType === state.lineType) return false;
    const nextLayerNames = new Set(getLayerNamesForType(nextType));
    const configuredRemovedLayers = state.layers.filter(layer=>!nextLayerNames.has(layer.name)).filter(layer=>
      clampNum(layer.layerPct) > 0 ||
      layer.hoppers.some((hopper,index)=>
        (index === 0 ? Math.abs(clampNum(hopper.pct) - 100) > 0.0001 : clampNum(hopper.pct) > 0) ||
        clampNum(hopper.weight) > 0 || !!hopper.resinName || !!hopper.track || !!hopper.pumpOff ||
        clampNum(hopper.usableHeight) > 0 || clampNum(hopper.circumference) > 0 || clampNum(hopper.usableGallons) > 0
      )
    );
    if (confirmDataLoss && configuredRemovedLayers.length && !confirm(`Changing to ${nextType} ${nextType === 1 ? "layer" : "layers"} will remove configured data for ${configuredRemovedLayers.map(layer=>layer.name).join(", ")}. Continue?`)){
      return false;
    }
    state.lineType = nextType;
    ensureLayers();
    syncLineTypeUI();
    rebuildUIFromState();
    saveSession();
    notifyActiveJobMutation({ immediate: true, kind: "line-type" });
    return true;
  }

  function hookLineTypeChoice(){
    const group = $("lineTypeToggle");
    if (!group || group._wired) return;
    group._wired = true;
    const choose = value=>{
      if (lockedLayerCount !== null) return;
      applyLineTypeChange(value);
    };
    group.addEventListener("click",event=>{
      const button = event.target.closest("[data-line-type]");
      if (button) choose(button.dataset.lineType);
    });
    group.addEventListener("keydown",event=>{
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      if (lockedLayerCount !== null) return;
      event.preventDefault();
      const idx = LINE_TYPES.indexOf(LINE_TYPES.includes(Number(state.lineType)) ? Number(state.lineType) : 3);
      const nextIdx = event.key === "ArrowLeft" ? Math.max(0, idx - 1) : Math.min(LINE_TYPES.length - 1, idx + 1);
      choose(LINE_TYPES[nextIdx]);
      group.querySelector(`[data-line-type="${LINE_TYPES[nextIdx]}"]`)?.focus();
    });
    syncLineTypeUI();
  }

  /* ============================
   * Derived layer count (RT Sync line identity)
   * ============================
   * Mirrors syncDerivedHopperNaming: the workspace identity decides, the
   * operator does not, and the same PolynLineIdentity module answers both
   * questions. Enforcement runs off the sync state only - never on a render
   * or Timeline tick - and is a no-op whenever the layer count already
   * matches, so no repeat mutation is ever published. */

  function derivedRequiredLayerCount(syncState = lineSync?.getState?.()){
    const required = window.PolynLineIdentity?.requiredLayerCountForSync(syncState);
    return required === undefined ? null : required;
  }

  function derivedLineConfiguration(syncState = lineSync?.getState?.()){
    return window.PolynLineIdentity?.getLineConfigurationForSync(syncState) || null;
  }

  /* ============================
   * Line Setup - Overview
   * ============================
   * A read-only restatement of what the connected line already dictates, so
   * the operator can confirm at a glance which end Layer A is on rather than
   * being asked during a scan. Reads the same PolynLineIdentity configuration
   * the scanners do; the layer count shown is the app's live one, so a manual
   * selection on an unmapped line still reads correctly. */

  function positionLabel(position){
    return position === "outside" ? "Outside" : position === "inside" ? "Inside" : "";
  }

  function renderLineOverview(syncState = lineSync?.getState?.()){
    const lineValue = $("lineOverviewLine");
    if (!lineValue) return;
    const configuration = derivedLineConfiguration(syncState);
    const configuredLayerCount = Number(configuration?.layerCount);
    const hasConfiguredLayout = Number.isInteger(configuredLayerCount) && configuredLayerCount > 0;
    const supportedConfiguration = !hasConfiguredLayout || LINE_TYPES.includes(configuredLayerCount);
    const layerCount = hasConfiguredLayout && !supportedConfiguration ? configuredLayerCount : (LINE_TYPES.includes(Number(state.lineType)) ? Number(state.lineType) : 3);

    lineValue.textContent = configuration ? String(configuration.lineNumber) : "—";
    lineValue.classList.toggle("lineOverviewUnknown", !configuration);
    const layersValue = $("lineOverviewLayers");
    if (layersValue) layersValue.textContent = String(layerCount);

    // The configuration's own layer count can disagree with the live one only
    // on an unmapped line, where the operator still picks manually. Trust the
    // live count for what to display, and only claim an orientation when the
    // line the rules came from actually has that many layers.
    const orderRows = configuration && configuration.layerCount === layerCount
      ? configuration.layerOrder
      : null;

    const order = $("lineOverviewOrder");
    const rows = $("lineOverviewOrderRows");
    const note = $("lineOverviewNote");
    if (order) order.hidden = !orderRows;
    if (rows){
      rows.replaceChildren();
      (orderRows || []).forEach(row => {
        const term = document.createElement("dt");
        term.textContent = row.layer;
        const detail = document.createElement("dd");
        detail.textContent = positionLabel(row.position);
        rows.append(term, detail);
      });
    }
    if (note){
      // A single-layer line has no inside/outside to report - saying so is
      // clearer than an empty section. An unresolved multilayer line says
      // nothing at all rather than implying an orientation it doesn't know.
      const single = layerCount === 1;
      const unsupported = !!configuration && !supportedConfiguration;
      if (unsupported){
        note.hidden = false;
        note.textContent = `${layerCount}-layer layout is configured but is not supported by this Recipe editor.`;
      }else{
        note.hidden = !single;
        note.textContent = single ? "Single layer" : "";
      }
    }
  }

  let unmappedWorkspaceNotice = "";

  // Hides the manual layer selector while a line dictates the configuration.
  // Nothing is shown in its place: Overview already reports the connected
  // line and its layer count, so a readout here would only repeat them.
  function applyLayerCountLock(syncState){
    const identity = window.PolynLineIdentity;
    const required = derivedRequiredLayerCount(syncState);
    lockedLayerCount = required;

    const group = $("lineTypeToggle");
    if (group) group.hidden = required !== null;
    // The heading goes with the control it labels - a stray "Layers" caption
    // over nothing is worse than no caption. Both come back the moment the
    // lock clears, which is the only state where manual selection applies.
    const layerCountGroup = $("setupLayerCountGroup");
    if (layerCountGroup) layerCountGroup.hidden = required !== null;
    syncLineTypeUI();

    // Development diagnostic only, once per workspace: a linked workspace we
    // cannot map is not an operator error, it just keeps manual selection.
    const workspace = identity?.linkedWorkspace(syncState) || null;
    if (workspace && required === null){
      if (unmappedWorkspaceNotice !== workspace.id){
        unmappedWorkspaceNotice = workspace.id;
        console.info(`RT Sync: workspace "${workspace.name || workspace.id}" is not a recognized Line 1-15; manual layer selection stays available.`);
      }
    }else if (!workspace){
      unmappedWorkspaceNotice = "";
    }
    return required;
  }

  let layerEnforcementScheduled = false;

  // Deferred out of the RT Sync render pass on purpose: applying a layer
  // change re-renders the whole workspace and emits an active-job mutation,
  // which would otherwise re-enter renderLineSync mid-render.
  function scheduleLayerCountEnforcement(){
    if (layerEnforcementScheduled) return;
    if (!LINE_TYPES.includes(Number(derivedRequiredLayerCount()))) return;
    layerEnforcementScheduled = true;
    setTimeout(()=>{
      layerEnforcementScheduled = false;
      enforceDerivedLayerCount();
    }, 0);
  }

  function enforceDerivedLayerCount(){
    const syncState = lineSync?.getState?.();
    const required = derivedRequiredLayerCount(syncState);
    if (required === null || Number(state.lineType) === required) return false;
    // While a remote payload is being applied, notifyActiveJobMutation
    // deliberately suppresses outgoing writes, so normalizing here would
    // change this device without ever telling the others. applyRemoteActive
    // always emits again once it settles, and that pass re-schedules this.
    if (syncState?.isApplyingRemote) return false;
    if (!LINE_TYPES.includes(Number(required))) return false;
    return applyLineTypeChange(required, { confirmDataLoss:false });
  }

  // Called from renderLineSync. Only schedules work when the linked line and
  // the current layer count actually disagree, so ordinary refreshes,
  // reconnects and pending-count updates cost nothing.
  function syncDerivedLayerCount(syncState){
    const required = applyLayerCountLock(syncState);
    if (required === null || Number(state.lineType) === required) return false;
    scheduleLayerCountEnforcement();
    return true;
  }

  function hookToggle(id, getOn, setOn){
    const el = $(id);
    if (!el || el._wired) return;
    el._wired = true;

    const flip = ()=>{
      setOn(!getOn());
      syncToggleUI(id, getOn());
      saveSession();
      validateAndCompute({ sync: false });
    };

    el.addEventListener("click",(e)=>{ e.preventDefault(); flip(); });
    el.addEventListener("keydown",(e)=>{
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); }
    });

    // initial
    syncToggleUI(id, getOn());
  }

  function hookCustomToggles(){
    hookLineTypeChoice();

    hookToggle(
      "showPumpOffToggle",
      ()=> !!state.showPumpOffTracked,
      (v)=> { state.showPumpOffTracked = !!v; }
    );

    hookTimelineDisplayChoices();

    hookToggle(
      "mobileTimelineToggle",
      ()=> !!state.mobileTimelineOnly,
      (v)=> applyMobileTimelineMode(!!v)
    );

    hookToggle(
      "mobileRecipeToggle",
      ()=> !!state.mobileRecipeOnly,
      (v)=> applyMobileRecipeMode(!!v)
    );
  }

  const SOURCE_LABEL_MODES = ["hide", "current", "current-next"];
  function normalizeSourceLabelsPref(value){
    return SOURCE_LABEL_MODES.includes(value) ? value : "hide";
  }

  // The Timeline Display sheet holds two radiogroups: Next resin (Show/Hide,
  // backed by state.timelineNextResin - the old "Enhanced tracking" switch)
  // and Source labels (Hide / Current / Current + Next). Wired once; the UI is
  // kept in sync by applyTimelineDisplayPrefs().
  function hookTimelineDisplayChoices(){
    const nextGroup = $("timelineNextResinChoice");
    if (nextGroup && !nextGroup._wired){
      nextGroup._wired = true;
      nextGroup.querySelectorAll("[data-timeline-next-resin]").forEach(btn=>{
        btn.addEventListener("click",()=>{
          state.timelineNextResin = btn.dataset.timelineNextResin === "show";
          applyTimelineDisplayPrefs();
          saveSession();
          validateAndCompute({ sync: false });
        });
      });
    }
    const sourceGroup = $("timelineSourceLabelsChoice");
    if (sourceGroup && !sourceGroup._wired){
      sourceGroup._wired = true;
      sourceGroup.querySelectorAll("[data-timeline-source-labels]").forEach(btn=>{
        btn.addEventListener("click",()=>{
          state.timelineSourceLabels = normalizeSourceLabelsPref(btn.dataset.timelineSourceLabels);
          applyTimelineDisplayPrefs();
          saveSession();
          validateAndCompute({ sync: false });
        });
      });
    }
    applyTimelineDisplayPrefs();
  }

  // Reflect state onto the two radiogroups and enforce the one interlock:
  // a Next source is meaningless when the Next resin is hidden, so
  // "Current + Next" falls back to Current-only behaviour and says why.
  function applyTimelineDisplayPrefs(){
    state.timelineSourceLabels = normalizeSourceLabelsPref(state.timelineSourceLabels);
    const nextShown = !!state.timelineNextResin;

    document.querySelectorAll("#timelineNextResinChoice [data-timeline-next-resin]").forEach(btn=>{
      const on = (btn.dataset.timelineNextResin === "show") === nextShown;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
    });
    document.querySelectorAll("#timelineSourceLabelsChoice [data-timeline-source-labels]").forEach(btn=>{
      const on = btn.dataset.timelineSourceLabels === state.timelineSourceLabels;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
      const isNextOption = btn.dataset.timelineSourceLabels === "current-next";
      btn.disabled = isNextOption && !nextShown;
    });

    const note = $("timelineSourceLabelsNote");
    if (note){
      const explain = state.timelineSourceLabels === "current-next" && !nextShown;
      note.hidden = !explain;
    }
    syncEnhancedTrackingAvailability();
  }

  // The effective source-label mode for rendering: "current-next" degrades to
  // "current" whenever the Next resin is hidden, so a hidden Next resin never
  // carries a Next source.
  function effectiveSourceLabelMode(){
    const mode = normalizeSourceLabelsPref(state.timelineSourceLabels);
    if (mode === "current-next" && !state.timelineNextResin) return "current";
    return mode;
  }


    function clampNum(x){
      if (x === null || x === undefined) return 0;
      const s = String(x).trim();
      if (s === "") return 0;
      const cleaned = s.replace(/,/g, "");
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : 0;
    }
    function normName(s){ return String(s || "").trim().replace(/\\s+/g, " "); }
    function keyName(s){ return normName(s).toUpperCase(); }
    // Re-keys a resin-code -> lot map through keyName(), the exact function
    // Resin Totals buckets its own totals by, so a lot stored
    // here is guaranteed findable later regardless of how the code was
    // spaced/capitalized when it was scanned or restored. Used both when a
    // scan/Saved Recipe apply sets a fresh map, and defensively when
    // restoring one from a session or RT Sync payload.
    function rekeyLotMap(raw){
      const out = {};
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
      Object.keys(raw).forEach(code=>{
        const key = keyName(code);
        const value = raw[code];
        if (key && typeof value === "string" && value.trim()) out[key] = value.trim();
      });
      return out;
    }
    function sum(arr){ return arr.reduce((a,b)=>a+b,0); }
    function fmtNum(n, d=2){ return Number.isFinite(n) ? n.toFixed(d) : "—"; }
    // Resin Totals pounds are entered and tracked without decimals -
    // truncate (not round-to-nearest) so e.g. 534.6 reads as 534, matching
    // the whole-pound units the operator already works in.
    function fmtLb(n){ return Number.isFinite(n) ? String(Math.floor(n)) : "—"; }
    function fmtTrim(n, d=3){
      if (!Number.isFinite(n)) return "—";
      return n.toFixed(d).replace(/\.0+$/,"").replace(/(\.\d*?)0+$/,"$1");
    }


    function hoursToHHMM(h){
      if (!Number.isFinite(h) || h < 0) return "—";
      const total = Math.floor(h*60 + 0.5);
      const hh = Math.floor(total/60);
      const mm = total % 60;
      return `${hh}h ${String(mm).padStart(2,"0")}m`;
    }
    function minutesToHHMM(mins){
      if (!Number.isFinite(mins) || mins < 0) return "—";
      const total = Math.floor(mins + 0.5);
      const hh = Math.floor(total/60);
      const mm = total % 60;
      return `${hh}h ${String(mm).padStart(2,"0")}m`;
    }

    // 3-layer's B is the core layer: pasting a skin layer (A/C) into it
    // should only carry over which resin is loaded, not that layer's blend
    // percentages - B's own split is set independently. Keyed on the
    // target, so it holds whichever layer the operator copied. Every other
    // target intentionally takes both pct and resinName (the grid's
    // copyLayer, and the Station executor's copyLayer command).
    function isResinOnlyCopyTarget(lineType, toName){
      return lineType === 3 && toName === "B";
    }

    function recomputeAutoH1(layer){
      // Sum hoppers 2-6; H1 = 100 - sum
      let sumOthers = 0;
      for (let i = 1; i < HOPPERS_PER_LAYER; i++){
        sumOthers += clampNum(layer.hoppers[i].pct);
      }
      let h1 = 100 - sumOthers;
      if (h1 < 0) h1 = 0;
      if (h1 > 100) h1 = 100;
      layer.hoppers[0].pct = h1;
    }

    // Hoppers whose blends were just written together (a clear, a paste, a
    // bulk edit): the hopper holding the most of the rest takes up the
    // difference (validation.balanceHopperBlends). Where no one hopper can,
    // H1 stays the remainder, as it was.
    function rebalanceLayer(layer, indexes){
      if (!indexes.length) return;
      const edits = {};
      indexes.forEach(i=>{ edits[i] = clampNum(layer.hoppers[i].pct); });
      const balance = validation.balanceHopperBlends(layer.hoppers, edits);
      if (balance.valid) balance.changed.forEach(i=>{ layer.hoppers[i].pct = balance.pcts[i]; });
      recomputeAutoH1(layer);
    }

    // The layer-row analogue of recomputeAutoH1: the first layer's own
    // percentage is not entered, it is derived as 100 - the other layers'
    // percentages (clamped 0-100), so the layer total is always 100. Pure,
    // like recomputeAutoH1 - callers gate it to the compact phone Recipe
    // view (autoFirstLayerPctActive()); it stays a plain manual field on
    // desktop/tablet for now. No-op below two layers: a single-layer line
    // has no other layers to derive from.
    function recomputeAutoFirstLayerPct(layers){
      if (!Array.isArray(layers) || layers.length < 2) return;
      let sumOthers = 0;
      for (let i = 1; i < layers.length; i++){
        sumOthers += clampNum(layers[i].layerPct);
      }
      let first = 100 - sumOthers;
      if (first < 0) first = 0;
      if (first > 100) first = 100;
      layers[0].layerPct = first;
    }

    function setStatus(html){
      const el = $("statusBox");
      if (el) el.innerHTML = html || "";
    }
    function getLayerNamesForType(lineType){
      if (lineType === 1) return ["A"];
      if (lineType === 5) return ["A","B","C","D","E"];
      return ["A","B","C"];
    }
    function ensureLayers(){
      const names = getLayerNamesForType(state.lineType);
      const prevByName = {};
      (state.layers || []).forEach(L => { if (L?.name) prevByName[L.name] = L; });

      state.layers = names.map(name => {
        const p = prevByName[name];
        if (p){
          return {
            name,
            layerPct: clampNum(p.layerPct),
            hoppers: Array.from({length:HOPPERS_PER_LAYER}, (_,i)=>{
              const h = p.hoppers?.[i] || {};
              return {
                pct: clampNum(h.pct),
                weight: clampNum(h.weight),
                resinName: normName(h.resinName || ""),
                track: !!h.track,
                pumpOff: !!h.pumpOff,
                ...(h.pumpOff && Number(h.pumpOffAt) > 0 ? { pumpOffAt: Number(h.pumpOffAt) } : {}),
                usableHeight: clampNum(h.usableHeight),
                circumference: clampNum(h.circumference),
                usableGallons: clampNum(h.usableGallons)
              };
            })
          };
        }
        return {
          name,
          layerPct: 0,
          hoppers: Array.from({length:HOPPERS_PER_LAYER}, (_,i)=>({
            pct: i === 0 ? 100 : 0,
            weight: 0,
            resinName: "",
            track: false,
            pumpOff: false,
            usableHeight: 0,
            circumference: 0,
            usableGallons: 0
          }))
        };
      });

      state.layers.forEach(recomputeAutoH1);

      state.offsets = Object.fromEntries(names.map(name=>[name, 0]));
    }

    function snapshotPayload(){
      // One place to serialize the plan, so every existing saveSession() call
      // in the recipe edit handlers persists it without being touched.
      commitNextRecipeWorking();
      const blocksOpen = {};
      DETAILS_IDS.forEach(id=>{
        const el = document.getElementById(id);
        if (el && typeof el.open === "boolean") blocksOpen[id] = !!el.open;
      });

      return {
        version: APP_VERSION,
        lineRate: state.lineRate,
        lineType: state.lineType,
        changeoverTime: state.changeoverTime,
        changeoverSetAt: state.changeoverSetAt,
        offsets: state.offsets,
        layers: state.layers,
        nextRecipe: state.nextRecipe,
        resinLots: state.resinLots,
        nextRecipeLots: state.nextRecipeLots,
        prodResinLb: state.prodResinLb,
        scrapResinLb: state.scrapResinLb,
        density: state.density,
        theme: state.theme,
        timeFormat: state.timeFormat,
        desktopRailStyle: state.desktopRailStyle,
        defaultScanAction: state.defaultScanAction,
        surfaceStyle: state.surfaceStyle,
        mobileTileStyle: state.mobileTileStyle,
        mobileBackgroundStyle: state.mobileBackgroundStyle,
        mobileTimelineAlarm: !!state.mobileTimelineAlarm,
        pumpOffAlarmSoundUri: state.pumpOffAlarmSoundUri || null,
        pumpOffAlarmSoundName: state.pumpOffAlarmSoundName || "Default alarm sound",
        pumpOffAlarmVibrate: state.pumpOffAlarmVibrate !== false,
        gauge: state.gauge,
        hopperNamingLine9: state.hopperNamingLine9,
        showPumpOffTracked: !!state.showPumpOffTracked,
        timelineNextResin: !!state.timelineNextResin,
        timelineSourceLabels: normalizeSourceLabelsPref(state.timelineSourceLabels),
        hookupSources: window.PolynHookupSources?.normalizeStore(state.hookupSources) || { current: {}, next: {} },
        mobileTimelineOnly: !!state.mobileTimelineOnly,
        mobileRecipeOnly: !!state.mobileRecipeOnly,
        smartHoppersEnabled: !!state.smartHoppersEnabled,
        hopperCircumference: state.hopperCircumference,
        blocksOpen
      };
    }

    function applySharedActiveJob(payload){
      const localPreferences = {
        density: state.density,
        theme: state.theme,
        timeFormat: state.timeFormat,
        desktopRailStyle: state.desktopRailStyle,
        defaultScanAction: state.defaultScanAction,
        surfaceStyle: state.surfaceStyle,
        mobileTileStyle: state.mobileTileStyle,
        mobileBackgroundStyle: state.mobileBackgroundStyle,
        mobileTimelineAlarm: state.mobileTimelineAlarm,
        pumpOffAlarmSoundUri: state.pumpOffAlarmSoundUri,
        pumpOffAlarmSoundName: state.pumpOffAlarmSoundName,
        pumpOffAlarmVibrate: state.pumpOffAlarmVibrate,
        showPumpOffTracked: state.showPumpOffTracked,
        timelineNextResin: state.timelineNextResin,
        // Display preference only - the hookup labels themselves (hookupSources)
        // are operational job state and come in from the shared payload.
        timelineSourceLabels: state.timelineSourceLabels,
        mobileTimelineOnly: state.mobileTimelineOnly,
        mobileRecipeOnly: state.mobileRecipeOnly,
        smartHoppersEnabled: state.smartHoppersEnabled,
        blocksOpen: snapshotPayload().blocksOpen
      };
      applyPayload({ ...payload, ...localPreferences }, { rebuildUI: true });
      saveSession();
    }

  
  /* ============================
   * Theme
   * ============================ */
  const systemColorScheme = globalThis.matchMedia?.("(prefers-color-scheme: dark)") || null;
  const touchOnlyThemePreferences = new Set(["oled-black", "vaporwave", "rose-pine"]);

  // OLED Black, Vaporwave, and Rosé Pine Dark are intentionally touch-shell
  // palettes. Disable their native <select> entries on a fine-pointer desktop
  // rather than relying on option display styling, which WebViews implement
  // inconsistently. A saved touch preference is retained and resumes when the
  // same device returns to its touch layout (for example, a folded tablet).
  function syncTouchOnlyThemeChoices(){
      const touchLayout = !isDesktopLayout();
      $("themeSel")?.querySelectorAll("option[data-touch-only-theme]").forEach(option=>{
        option.hidden = !touchLayout;
        option.disabled = !touchLayout;
      });
      return touchLayout;
  }

  // Gruvbox Dark/Light and Industrial Slate/Dark share one flat, borderless
  // side-rail surface - the "terminal" rail. The stylesheet used to name all
  // four in every selector that painted it, which meant 31 copies of a
  // 134-character selector in desktop.css and no way to add a theme to the
  // group without editing every one of them. That is exactly how the rail
  // drifted into resizing itself for those four themes only.
  //
  // Derive the group here instead. CSS matches body[data-rail-surface="terminal"]
  // and adding a theme to the family is one line.
  //
  // index.html hard-codes this attribute alongside data-theme so the default
  // theme (Industrial Slate, a member) paints its rail correctly before this
  // script runs; keep the two in step.
  const TERMINAL_RAIL_THEMES = new Set([
    "gruvbox-dark", "gruvbox-light", "industrial-slate", "industrial-slate-dark",
  ]);

  // The second grouping: a theme FAMILY, which is a different idea from the
  // rail surface above (Industrial Slate shares the rail but is not Gruvbox).
  // styles.css carried 48 copies of the paired selector for this one, almost
  // all of it mobile - home tiles, tile styles, section headers.
  const THEME_FAMILIES = new Map([
    ["gruvbox-dark", "gruvbox"],
    ["gruvbox-light", "gruvbox"],
  ]);

  function applyThemeGroupings(theme){
      if (!document.body) return;
      if (TERMINAL_RAIL_THEMES.has(theme)) document.body.setAttribute("data-rail-surface", "terminal");
      else document.body.removeAttribute("data-rail-surface");

      const family = THEME_FAMILIES.get(theme);
      if (family) document.body.setAttribute("data-theme-family", family);
      else document.body.removeAttribute("data-theme-family");
  }

  function applyTheme(t){
      const saved = String(t || "");
      const migrations = new Map([
        ["system", "system"],
        ["auto", "system"],
        // The original bare "light" / "dark" palettes were retired; a saved
        // selection migrates to the Ayu Light / Ayu Dark successors.
        ["light", "ayu-light"],
        ["industrial-slate", "industrial-slate"],
        ["dark", "ayu-dark"],
        ["industrial-slate-dark", "industrial-slate-dark"],
        ["oled-black", "oled-black"],
        ["amoled", "oled-black"],
        ["vaporwave", "vaporwave"],
        ["gruvbox-dark", "gruvbox-dark"],
        ["gruvbox-light", "gruvbox-light"],
        ["newsprint", "newsprint"],
        // Kanagawa Lotus was replaced before release; retain its key so an
        // early local selection lands on the intended Newsprint successor.
        ["kanagawa-lotus", "newsprint"],
        ["ayu-light", "ayu-light"],
        ["ayu-mirage", "ayu-mirage"],
        ["mirage", "ayu-mirage"],
        ["ayu-dark", "ayu-dark"],
        ["nord", "nord"],
        ["rose-pine", "rose-pine"],
        ["rose-pine-dark", "rose-pine"],
        ["rose-pine-moon", "rose-pine"],
        ["rose-pine-dawn", "rose-pine-dawn"],
        ["rose-pine-light", "rose-pine-dawn"],
        ["everforest", "everforest"],
        ["evergreen", "everforest"],
        // Evergreen Light has been retired. Retain the aliases so a saved
        // selection migrates naturally to Evergreen instead of falling back
        // to an unrelated theme.
        ["everforest-light", "everforest"],
        ["evergreen-light", "everforest"]
      ]);
      // Unknown themes have a deterministic Industrial Slate fallback. Legacy
      // aliases remain accepted so stored/imported preferences survive theme
      // naming changes without leaving a value the selector cannot display.
      const preference = migrations.get(saved) || "industrial-slate";
      const touchLayout = syncTouchOnlyThemeChoices();
      const resolvedTheme = preference === "system"
        ? (systemColorScheme?.matches ? "industrial-slate-dark" : "industrial-slate")
        : preference;
      const theme = !touchLayout && touchOnlyThemePreferences.has(preference)
        ? "industrial-slate"
        : resolvedTheme;

      document.documentElement.setAttribute("data-theme", theme);
      document.body.setAttribute("data-theme", theme);
      applyThemeGroupings(theme);

      const sel = $("themeSel");
      if (sel) sel.value = theme === "industrial-slate" && touchOnlyThemePreferences.has(preference)
        ? "industrial-slate"
        : preference;

      state.theme = preference;

  }

  function handleSystemColorSchemeChange(){
      if (state.theme === "system") applyTheme("system");
  }
  if (systemColorScheme?.addEventListener){
      systemColorScheme.addEventListener("change", handleSystemColorSchemeChange);
  } else {
      systemColorScheme?.addListener?.(handleSystemColorSchemeChange);
  }

    function applyDensity(d){
      const allowed = new Set(["spacious","comfort","compact","dense","maximum"]);
      const density = allowed.has(String(d)) ? String(d) : "comfort";
      document.body.setAttribute("data-density", density);
      const sel = $("densitySel");
      if (sel) sel.value = density;
      state.density = density;
    }

    function applyTimeFormat(value){
      const timeFormat = String(value) === "24" ? "24" : "12";
      state.timeFormat = timeFormat;
      const sel = $("timeFormatSel");
      if (sel) sel.value = timeFormat;
      syncChangeoverTimeDisplay();
    }

    function applyDefaultScanAction(value){
      const allowed = new Set(["ask", "heat_sheet", "job_traveler", "dosing_screen"]);
      const defaultScanAction = allowed.has(String(value)) ? String(value) : "ask";
      state.defaultScanAction = defaultScanAction;
      const sel = $("defaultScanActionSel");
      if (sel) sel.value = defaultScanAction;
    }

    function normalizeRecipeLayerOrientation(value){
      return value === "top" ? "top" : "left";
    }

    function loadRecipeLayerOrientation(){
      try{
        return normalizeRecipeLayerOrientation(localStorage.getItem(LS_RECIPE_LAYER_ORIENTATION_KEY));
      }catch(error){
        return "left";
      }
    }

    function saveRecipeLayerOrientation(){
      try{
        localStorage.setItem(LS_RECIPE_LAYER_ORIENTATION_KEY, state.recipeLayerOrientation);
      }catch(error){
        showStorageWarning("Display preference could not be saved on this device.");
      }
    }

    function applyRecipeLayerOrientation(value, { render = false, persist = false } = {}){
      state.recipeLayerOrientation = normalizeRecipeLayerOrientation(value);
      const select = $("recipeLayerOrientationSel");
      if (select) select.value = state.recipeLayerOrientation;
      if (persist) saveRecipeLayerOrientation();
      // Rendering replaces only the Recipe panel's presentation. It does not
      // validate, save, or synchronize recipe data.
      if (render) renderSplitsArea();
    }

    function defaultSurfaceStyle(){
      return "layered-flat";
    }

    function applySurfaceStyle(value){
      const allowed = new Set(["elevated", "flat", "layered-flat", "accent-frame", "divided", "low-elevation"]);
      const storedSurfaceStyle = allowed.has(String(value)) ? String(value) : defaultSurfaceStyle();
      // Desktop surface selection was retired in favor of Layered Flat. Keep
      // the stored value solely so the existing mobile presentation does not
      // change as a side effect of this desktop-only decision.
      const renderedSurfaceStyle = isDesktopLayout()
        ? "layered-flat"
        : storedSurfaceStyle;
      state.surfaceStyle = storedSurfaceStyle;
      document.body.setAttribute("data-surface-style", renderedSurfaceStyle);
    }

    function applyDesktopRailStyle(value){
      const allowed = new Set(["filled", "underline"]);
      // Values from the short-lived six-style experiment intentionally fall
      // back to Solid selected strip once the chooser is reduced again.
      const style = allowed.has(String(value)) ? String(value) : "filled";
      state.desktopRailStyle = style;
      document.body.dataset.desktopRailStyle = style;
      const select = $("desktopRailStyleSel");
      if (select) select.value = style;
    }

    function applyMobileTileStyle(value){
      const style = "minimal";
      state.mobileTileStyle = style;
      document.body.dataset.mobileTileStyle = style;
      document.querySelectorAll("[data-mobile-tile-style]").forEach(button=>{
        button.setAttribute("aria-checked", String(button.dataset.mobileTileStyle === style));
      });
    }

    function applyMobileBackgroundStyle(value){
      const style = "theme-native";
      state.mobileBackgroundStyle = style;
      document.body.dataset.mobileBackgroundStyle = style;
      document.querySelectorAll("[data-mobile-background-style]").forEach(button=>{
        button.setAttribute("aria-checked", String(button.dataset.mobileBackgroundStyle === style));
      });
    }

    function applyMobileTimelineAlarm(enabled){
      state.mobileTimelineAlarm = !!enabled;
      const toggle = $("mobileTimelineAlarmToggle");
      if (toggle) toggle.checked = state.mobileTimelineAlarm;
      const status = $("mobileTimelineAlarmStatus");
      if (status){
        const notificationState = "Notification" in window ? Notification.permission : "unsupported";
        status.textContent = state.mobileTimelineAlarm
          ? (notificationState === "granted" ? "Sound, vibration, and notifications enabled." : "Sound and vibration enabled while Resin.Tools is open.")
          : "Sound and vibration while Resin.Tools is open.";
      }
      if (!state.mobileTimelineAlarm){
        pumpOffAlertTimers.forEach(timer=>clearTimeout(timer));
        pumpOffAlertTimers.clear();
        navigator.vibrate?.(0);
      }
    }

    // What turning the alarm on asks of the browser, in the operator's own
    // tap: the audio woken, one tick of vibration, the service worker, and
    // the notification permission. Shared by the floor UI's toggle and the
    // presentation layers' setTimelineAlarm command.
    async function primeTimelineAlarm(){
      try{
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass){
          pumpOffAudioContext ||= new AudioContextClass();
          await pumpOffAudioContext.resume();
        }
        navigator.vibrate?.(1);
        if ("serviceWorker" in navigator) await navigator.serviceWorker.register("service-worker.js");
        if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
      }catch(_error){}
    }

    // Sound/vibrate are only meaningful for the native full-screen alarm
    // (see syncNativeTimelineAlarms below) - the web-only in-page beep has no
    // sound choice, so the Change/Preview/Vibrate controls stay hidden there.
    function applyPumpOffAlarmSound(uri, name, vibrate){
      state.pumpOffAlarmSoundUri = uri || null;
      state.pumpOffAlarmSoundName = name || "Default alarm sound";
      state.pumpOffAlarmVibrate = vibrate !== false;
      const nameEl = $("pumpOffAlarmSoundName");
      if (nameEl) nameEl.textContent = state.pumpOffAlarmSoundName;
      const vibrateToggle = $("pumpOffAlarmVibrateToggle");
      if (vibrateToggle) vibrateToggle.checked = state.pumpOffAlarmVibrate;
      const nativeAvailable = !!nativePumpOffAlarm();
      document.body.classList.toggle("native-pump-off-alarm", nativeAvailable);
      const soundRow = $("pumpOffAlarmSoundRow");
      const vibrateRow = $("pumpOffAlarmVibrateRow");
      if (soundRow) soundRow.hidden = !nativeAvailable;
      if (vibrateRow) vibrateRow.hidden = !nativeAvailable;
    }

    function playPumpOffAlarm(){
      try{
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        pumpOffAudioContext ||= new AudioContextClass();
        const start = pumpOffAudioContext.currentTime;
        [0,.34,.68].forEach(offset=>{
          const oscillator = pumpOffAudioContext.createOscillator();
          const gain = pumpOffAudioContext.createGain();
          oscillator.frequency.value = 880;
          gain.gain.setValueAtTime(.0001,start+offset);
          gain.gain.exponentialRampToValueAtTime(.22,start+offset+.02);
          gain.gain.exponentialRampToValueAtTime(.0001,start+offset+.24);
          oscillator.connect(gain).connect(pumpOffAudioContext.destination);
          oscillator.start(start+offset);
          oscillator.stop(start+offset+.25);
        });
      }catch(_error){}
    }

    async function showPumpOffNotification(item){
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      const title = `Pump off ${item.hopperLabel}`;
      const options = { body:item.resinName ? `${item.resinName} is due now.` : "Hopper pump-off is due now.", tag:`pump-off-${item.layer}-${item.hopperLabel}`, vibrate:[500,200,500] };
      try{
        const registration = await navigator.serviceWorker?.getRegistration();
        if (registration) await registration.showNotification(title,options);
        else new Notification(title,options);
      }catch(_error){}
    }

    function firePumpOffAlert(item){
      if (!state.mobileTimelineAlarm || item._ref.h.pumpOff) return;
      navigator.vibrate?.([500,200,500,200,800]);
      playPumpOffAlarm();
      showPumpOffNotification(item);
      document.querySelector(".pumpOffAlarmBanner")?.remove();
      // A presentation layer over the app (Slate) hides the floor UI and
      // with it this banner: it is asked first, and shows its own when it
      // cancels the event. Dismiss stops the vibration either way.
      const asked = new CustomEvent("polyn:pump-off-alert", {
        cancelable: true,
        detail: { hopper: item.hopperLabel, resin: item.resinName || "", dismiss: () => navigator.vibrate?.(0) }
      });
      if (!document.dispatchEvent(asked)) return;
      const banner = document.createElement("div");
      banner.className = "pumpOffAlarmBanner";
      banner.setAttribute("role","alert");
      banner.innerHTML = `<strong>Pump off ${item.hopperLabel}</strong><span>${item.resinName || "Tracked hopper"} is due now.</span><button type="button">Dismiss</button>`;
      banner.querySelector("button").addEventListener("click",()=>{ navigator.vibrate?.(0); banner.remove(); });
      document.body.appendChild(banner);
    }

    function schedulePumpOffAlerts(flat,changeoverDate){
      pumpOffAlertTimers.forEach(timer=>clearTimeout(timer));
      pumpOffAlertTimers.clear();
      if (!state.mobileTimelineAlarm || !changeoverDate) return;
      const now = Date.now();
      flat.filter(item=>item.startByDate && !item.pumpOff).forEach(item=>{
        const due = item.startByDate.getTime();
        if (due <= now) return;
        const key = `${item.layer}:${item.hopperLabel}:${due}`;
        const arm = ()=>{
          const remaining = due-Date.now();
          if (remaining > 1000){
            pumpOffAlertTimers.set(key,setTimeout(arm,Math.min(remaining,2147483647)));
            return;
          }
          pumpOffAlertTimers.delete(key);
          firePumpOffAlert(item);
        };
        pumpOffAlertTimers.set(key,setTimeout(arm,Math.min(due-now,2147483647)));
      });
    }

    // --- native (Android) Timeline alarms ---------------------------------
    //
    // The web alarm above (setTimeout + Web Audio + navigator.vibrate) only
    // fires while this page's JS is actually running - Android suspends a
    // backgrounded/screen-off WebView's timers, so it silently never fires
    // there. This is the native replacement: a real OS-scheduled, full-
    // screen alarm-clock-style alert via AlarmManager (PumpOffAlarmPlugin,
    // a small custom native plugin - see android/app/src/main/java/tools/
    // resin/app/PumpOffAlarm*.java), which wakes the screen and shows over
    // the lock screen even while the app or screen is closed. No Capacitor
    // script is loaded anywhere in this app (see android-back-button.js) -
    // native already injects Plugins.PumpOffAlarm/LocalNotifications on its
    // own, same as Plugins.App/Camera. LocalNotifications is still used
    // only for its POST_NOTIFICATIONS permission request below - the actual
    // alarm scheduling and channel are entirely PumpOffAlarm's own.
    function nativeLocalNotifications(){ return window.Capacitor?.Plugins?.LocalNotifications || null; }
    function nativePumpOffAlarm(){ return window.Capacitor?.Plugins?.PumpOffAlarm || null; }

    // A stable 1..2147483647 int (Android notification ids are 32-bit) from
    // workspace+layer+hopper identity only - deliberately NOT from anything
    // that changes on every edit (changeover time, weight, resin). The same
    // hopper always maps to the same id, so re-scheduling it just replaces
    // the existing notification (Android's own behavior for re-scheduling a
    // known id) instead of ever duplicating one.
    function stableNotificationId(seed){
      let hash = 2166136261;
      for (let i = 0; i < seed.length; i++){
        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      return ((hash >>> 0) % 2147483647) + 1;
    }

    // Resyncs native alarms to exactly what the web timers above just
    // computed - reuses the same flat/changeoverDate schedulePumpOffAlerts
    // was just given, rather than a second pass over state. Called from
    // every validateAndCompute, which is already the single place every
    // trigger this needs to react to (data edits, track/untrack, pump-off,
    // deadline changes, RT Sync apply, the alarm toggle itself) already
    // flows through - see the call site above. A no-op on web/desktop:
    // nativePumpOffAlarm() is null there.
    function readScheduledAlarmIds(){
      try{
        const raw = localStorage.getItem(LS_SCHEDULED_ALARMS_KEY);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter(id=>Number.isInteger(id) && id > 0));
      }catch(_error){ return new Set(); }
    }

    function writeScheduledAlarmIds(ids){
      try{
        localStorage.setItem(LS_SCHEDULED_ALARMS_KEY, JSON.stringify([...ids]));
      }catch(_error){
        // Losing the record only costs the stale-cancel guarantee on the next
        // cold start; alarms themselves are already with the OS.
      }
    }

    async function syncNativeTimelineAlarms(flat, changeoverDate){
      const PumpOffAlarm = nativePumpOffAlarm();
      if (!PumpOffAlarm) return;

      const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "local";
      const desired = new Map();
      if (state.mobileTimelineAlarm && changeoverDate){
        (flat || []).forEach(item=>{
          if (!item.startByDate || item.pumpOff) return;
          const due = item.startByDate.getTime();
          if (due <= Date.now()) return; // matches schedulePumpOffAlerts: never (re)notify for something already due/late
          const id = stableNotificationId(`${workspaceId}:${item.layer}:${item.hopperLabel}`);
          desired.set(id, {
            id,
            title: `Pump off ${item.hopperLabel}`,
            body: item.resinName ? `${item.resinName} is due now.` : "Hopper pump-off is due now.",
            at: due,
            sound: state.pumpOffAlarmSoundUri || null,
            vibrate: state.pumpOffAlarmVibrate !== false
          });
        });
      }

      // Union of this run's record and the previous run's, so an alarm armed
      // before the app was last closed is still a cancel candidate now.
      const known = new Set([...scheduledTimelineNotificationIds, ...readScheduledAlarmIds()]);
      const toCancel = [...known].filter(id=>!desired.has(id));
      try{
        if (toCancel.length) await PumpOffAlarm.cancel({ notifications: toCancel.map(id=>({ id })) });
        if (desired.size) await PumpOffAlarm.schedule({ notifications: [...desired.values()] });
      }catch(error){
        // The record is deliberately left alone on failure. Claiming an alarm
        // was cancelled when the call threw would drop it out of every future
        // cancel list and strand it in the OS permanently.
        console.error("Timeline alarms: failed to sync native alarms.", error);
        return;
      }
      scheduledTimelineNotificationIds = new Set(desired.keys());
      writeScheduledAlarmIds(scheduledTimelineNotificationIds);
    }

    // Called once at init and again on every foreground resume (native
    // only, see setup below): picks up "Open Resin.Tools" being tapped on
    // the full-screen alarm screen and navigates to Timeline, reusing the
    // existing setWorkspacePanel navigation rather than a new API. A no-op
    // the vast majority of the time - PumpOffAlarmPlugin.consumeLaunchIntent
    // only returns true once, immediately after that specific tap.
    async function checkNativePumpOffAlarmLaunch(){
      const PumpOffAlarm = nativePumpOffAlarm();
      if (!PumpOffAlarm) return;
      try{
        const { openTimeline } = await PumpOffAlarm.consumeLaunchIntent();
        if (openTimeline) setWorkspacePanel("resultsBlock", { reveal: true });
      }catch(error){
        console.error("Timeline alarms: failed to check the native launch intent.", error);
      }
    }

    // Called only from the alarm toggle's own change handler (operator just
    // turned it on) - never at launch or from session/payload restore.
    // Three independent Android gates, checked in order: the ordinary
    // per-app notification permission (still requested through
    // LocalNotifications - POST_NOTIFICATIONS is one permission regardless
    // of which plugin posts the notification), then the two full-screen-
    // alarm-specific ones PumpOffAlarm itself needs. A denial of the later
    // gates still leaves a working, just less-unmissable, alarm - each
    // failure message says exactly what degrades rather than blocking the
    // toggle.
    async function requestNativeTimelineAlarmPermission(){
      const LocalNotifications = nativeLocalNotifications();
      const PumpOffAlarm = nativePumpOffAlarm();
      const status = $("mobileTimelineAlarmStatus");
      if (!LocalNotifications || !PumpOffAlarm) return;
      try{
        let permission = await LocalNotifications.checkPermissions();
        if (permission.display !== "granted") permission = await LocalNotifications.requestPermissions();
        if (permission.display !== "granted"){
          if (status) status.textContent = "Notifications are turned off for Resin Tools, so alarms won't fire while the app is closed or the screen is off - sound and vibration still work while it's open. Turn this off and on to ask again, or enable notifications for Resin Tools in Android Settings.";
          return;
        }

        const exactAlarm = await PumpOffAlarm.checkExactAlarmPermission();
        if (!exactAlarm.granted) await PumpOffAlarm.requestExactAlarmPermission();

        const fullScreenIntent = await PumpOffAlarm.checkFullScreenIntentPermission();
        if (!fullScreenIntent.granted){
          await PumpOffAlarm.requestFullScreenIntentPermission();
          if (status) status.textContent = "Alarms are on, but Android is blocking the full-screen alarm screen for Resin Tools - it'll still notify, just without waking the screen. Enable \"Full screen notifications\" for Resin Tools in Android Settings to fix this.";
          validateAndCompute({ sync: false });
          return;
        }

        if (status) status.textContent = "Full-screen alarm, sound, vibration, and notifications enabled - alarms will fire even while the app is closed or the screen is off.";
        validateAndCompute({ sync: false });
      }catch(error){
        console.error("Timeline alarms: failed to request alarm permissions.", error);
      }
    }

    function syncChangeoverTimeDisplay(){
      const display=$("changeoverTimeDisplay");
      if(!display) return;
      const value=state.changeoverTime || "";
      if(!/^\d{2}:\d{2}$/.test(value)){ display.textContent="Set time"; return; }
      const [hours,minutes]=value.split(":").map(Number);
      if(state.timeFormat === "24"){
        display.textContent=`${String(hours).padStart(2,"0")}:${String(minutes).padStart(2,"0")}`;
        return;
      }
      const suffix=hours>=12 ? "PM" : "AM";
      display.textContent=`${hours % 12 || 12}:${String(minutes).padStart(2,"0")} ${suffix}`;
    }

    function syncMobileLineRateReadout(){
      const readout = $("mobileLineRateReadout");
      if (!readout) return;
      // No " lb/hr" suffix here - the gauge tile's own label ("Output
      // (lb/hr)") already carries the unit, right above this value.
      readout.textContent = state.lineRate > 0
        ? state.lineRate.toLocaleString([], { maximumFractionDigits:2 })
        : "Not set";
    }

    function applyPayload(payload, {rebuildUI=true} = {}){
      if (!payload || typeof payload !== "object") return;

      state.lineRate = clampNum(payload.lineRate);
      state.gauge = 0;
      state.lineType = [1,3,5].includes(Number(payload.lineType)) ? Number(payload.lineType) : 3;
      state.changeoverTime = payload.changeoverTime || "";
      state.changeoverSetAt = state.changeoverTime
        ? (Number.isFinite(payload.changeoverSetAt) ? payload.changeoverSetAt : Date.now())
        : null;
      state.offsets = {};
      // Sessions written before the planned recipe existed simply have no
      // nextRecipe field, and anything that fails recipe validation is
      // discarded rather than half-restored - either way this lands on null,
      // which is the same as "nothing planned". No migration step needed.
      state.nextRecipe = window.PolynNextRecipe?.normalize(payload.nextRecipe) ?? null;
      // Same reasoning as nextRecipe just above: a session/payload written
      // before this field existed simply has none, and rekeyLotMap already
      // discards anything malformed - both land on {}, meaning "no scanned
      // lots", with no migration step needed.
      state.resinLots = rekeyLotMap(payload.resinLots);
      state.nextRecipeLots = rekeyLotMap(payload.nextRecipeLots);
      // Drop the in-memory working copy so the grid rebuilds from the plan we
      // just took on. Without this, a plan arriving from another device would
      // be silently overwritten by this device's stale working array the next
      // time anything triggered a save.
      nextRecipeWorking = null;
      // A plan arriving from another device has to announce itself. The marker
      // is otherwise only refreshed when this device commits or switches pages,
      // so a receiving device would show no sign a plan had appeared until the
      // operator happened to touch Recipe.
      syncPlannedRecipeIndicator();
      // A session/remote payload replaces both editable recipe documents, so
      // its arrival starts fresh histories rather than retaining stale local
      // snapshots that could undo into the received recipes.
      discardRecipeEditHistory("current");
      discardRecipeEditHistory("next");
      state.prodResinLb = clampNum(payload.prodResinLb);
      state.scrapResinLb = clampNum(payload.scrapResinLb);

      applyTheme(payload.theme || "industrial-slate");
      applyDensity(payload.density || "comfort");
      applyTimeFormat(payload.timeFormat || "12");
      applyDefaultScanAction(payload.defaultScanAction || "ask");
      applySurfaceStyle(payload.surfaceStyle || defaultSurfaceStyle());
      applyDesktopRailStyle(payload.desktopRailStyle || "filled");
        applyMobileTileStyle("minimal");
        applyMobileBackgroundStyle("theme-native");
      applyMobileTimelineAlarm(!!payload.mobileTimelineAlarm);
      applyPumpOffAlarmSound(payload.pumpOffAlarmSoundUri || null, payload.pumpOffAlarmSoundName || "Default alarm sound", payload.pumpOffAlarmVibrate !== false);
      $("lineRate").value = String(state.lineRate);
      // Custom toggles
      state.hopperNamingLine9 = (payload.hopperNamingLine9 === "main") ? "main" : "standard";
      state.showPumpOffTracked = !!payload.showPumpOffTracked;
      state.timelineNextResin = !!payload.timelineNextResin;
      state.timelineSourceLabels = normalizeSourceLabelsPref(payload.timelineSourceLabels);
      // Sanitized defensively here, then pruned against the recipes once
      // state.layers is rebuilt below (reconcileHookupSources in
      // validateAndCompute). A payload written before this field existed has
      // none, which lands on an empty store - no migration step.
      state.hookupSources = window.PolynHookupSources?.normalizeStore(payload.hookupSources) || { current: {}, next: {} };
      state.mobileTimelineOnly = !!payload.mobileTimelineOnly;
      applyMobileTimelineMode(state.mobileTimelineOnly);
      state.mobileRecipeOnly = !!payload.mobileRecipeOnly;
      applyMobileRecipeMode(state.mobileRecipeOnly);
      state.smartHoppersEnabled = !!payload.smartHoppersEnabled;


      syncLineTypeUI();
      $("changeoverTime").value = state.changeoverTime;
      syncChangeoverTimeDisplay();


      const names = getLayerNamesForType(state.lineType);
      const oldLayers = Array.isArray(payload.layers) ? payload.layers : [];
      state.layers = names.map(name => {
        const found = oldLayers.find(x => x?.name === name) || {};
        const layerPct = clampNum(found.layerPct);
        const hoppers = Array.from({length:HOPPERS_PER_LAYER}, (_,i)=>{
          const fh = found?.hoppers?.[i] || {};
          return {
            pct: clampNum(fh.pct),
            weight: clampNum(fh.weight),
            resinName: normName(fh.resinName || ""),
            track: !!fh.track,
            pumpOff: !!fh.pumpOff,
            ...(fh.pumpOff && Number(fh.pumpOffAt) > 0 ? { pumpOffAt: Number(fh.pumpOffAt) } : {}),
            usableHeight: clampNum(fh.usableHeight),
            circumference: clampNum(fh.circumference),
            usableGallons: clampNum(fh.usableGallons)
          };
        });
        return { name, layerPct, hoppers };
      });

      // Smart Hoppers originally persisted circumference on each hopper.
      // Promote an older payload's first available value to the one shared
      // workspace setting; a supplied top-level value always wins.
      const legacyCircumference = oldLayers.flatMap(layer=>layer?.hoppers || [])
        .map(hopper=>clampNum(hopper?.circumference)).find(value=>value > 0);
      state.hopperCircumference = payload.hopperCircumference === undefined
        ? (legacyCircumference || 0)
        : clampNum(payload.hopperCircumference);

      state.offsets = Object.fromEntries(names.map(layerName=>[layerName, 0]));

      const lineRateEl = $("lineRate");
      if (lineRateEl) lineRateEl.value = String(state.lineRate);
      syncLineTypeUI();

      const coEl = $("changeoverTime");
      if (coEl) coEl.value = state.changeoverTime;
      syncChangeoverTimeDisplay();

      if (rebuildUI) rebuildUIFromState(payload);
      else validateAndCompute();
    }

  
  /* ============================
   * Persistence (session + configs)
   * ============================ */
  function saveSession(){
      const result = writeJson(localStorage, LS_SESSION_KEY, snapshotPayload());
      // Station bridge: say the committed state moved. Deliberately AFTER
      // snapshotPayload(), which commits the working Next Recipe, and
      // deliberately outside the failure branch below - state moved whether or
      // not persisting it worked. Safe on this keystroke-rate path because
      // publish() only increments a revision and queues at most one coalesced
      // notification per tick; nothing is cloned unless a consumer asks.
      stationBridgeHandle?.publish();
      if (!result.ok){
        showStorageWarning("Autosave failed. Changes may be lost when this page closes.");
        return false;
      }
      return true;
    }
    function loadSession(){
      try{
        const raw = localStorage.getItem(LS_SESSION_KEY);
        if (!raw) return false;
        applyPayload(JSON.parse(raw), {rebuildUI:true});
        return true;
      }catch(e){ return false; }
    }
    function clearSession(){
      try{ localStorage.removeItem(LS_SESSION_KEY); }catch(e){}
    }

    // Recipes
    function readConfigs(){
      try{
        const raw = localStorage.getItem(LS_CONFIGS_KEY);
        if (!raw) return {};
        const obj = JSON.parse(raw);
        return (obj && typeof obj === "object") ? obj : {};
      }catch(e){ return {}; }
    }
    function writeConfigs(obj){
      return writeJson(localStorage, LS_CONFIGS_KEY, obj).ok;
    }
    function recipeStatus(msg, type="ok"){
      const el = $("recipeStatus");
      if (!el) return;
      const cls = type==="bad" ? "status bad" : (type==="warn" ? "status" : "status ok");
      const status = document.createElement("div");
      status.className = cls;
      const message = document.createElement("div");
      message.style.fontWeight = "950";
      message.textContent = msg;
      status.appendChild(message);
      el.replaceChildren(status);
      setTimeout(()=>{ el.replaceChildren(); }, 4500);
    }
    function refreshConfigDropdown(selectName){
      const configs = readConfigs();
      const sel = $("savedConfigs");
      if (!sel) return;

      const names = Object.keys(configs).sort((a,b)=>a.localeCompare(b));
      sel.innerHTML = "";
      if (names.length === 0){
        const o = document.createElement("option");
        o.value = "";
        o.textContent = "— none saved —";
        sel.appendChild(o);
        return;
      }
      names.forEach(n=>{
        const o = document.createElement("option");
        o.value = n;
        o.textContent = n;
        sel.appendChild(o);
      });
      if (selectName && names.includes(selectName)) sel.value = selectName;
    }

    function normalizeConfigName(name){ return String(name || "").trim().replace(/\\s+/g, " "); }

    function saveNamedConfig(){
      const name = normalizeConfigName($("configName")?.value);
      if (!name){ recipeStatus("Please enter a config name first.", "warn"); return; }
      const configs = readConfigs();
      configs[name] = snapshotPayload();
      if (!writeConfigs(configs)){
        recipeStatus(`Could not save "${name}". Browser storage is unavailable or full.`, "bad");
        return;
      }
      refreshConfigDropdown(name);
      recipeStatus(`Saved config: "${name}"`, "ok");
      lineSync?.notifySavedSetupUpsert(name, configs[name]);
    }
    function loadSelectedConfig(){
      const sel = $("savedConfigs")?.value;
      if (!sel){ recipeStatus("No config selected.", "warn"); return; }
      const configs = readConfigs();
      const payload = configs[sel];
      if (!payload){ recipeStatus("Selected config not found.", "bad"); return; }
      applyPayload(payload, {rebuildUI:true});
      const cn = $("configName"); if (cn) cn.value = sel;
      recipeStatus(`Loaded config: "${sel}"`, "ok");
      saveSession();
      notifyActiveJobMutation({ immediate: true, kind: "load-saved-setup" });
    }
    function renameSelectedConfig(){
      const oldName = $("savedConfigs")?.value;
      if (!oldName){ recipeStatus("No config selected to rename.", "warn"); return; }
      const newName = normalizeConfigName($("configName")?.value);
      if (!newName){ recipeStatus("Enter the new name in the Config name field.", "warn"); return; }
      const configs = readConfigs();
      if (!configs[oldName]){ recipeStatus("Selected config not found.", "bad"); return; }
      if (oldName !== newName && configs[newName]){
        recipeStatus("A config with that name already exists.", "warn");
        return;
      }
      configs[newName] = configs[oldName];
      delete configs[oldName];
      if (!writeConfigs(configs)){
        recipeStatus(`Could not rename "${oldName}". Browser storage is unavailable or full.`, "bad");
        return;
      }
      refreshConfigDropdown(newName);
      recipeStatus(`Renamed "${oldName}" → "${newName}"`, "ok");
      lineSync?.notifySavedSetupRename(oldName, newName);
    }
    function deleteSelectedConfig(){
      const name = $("savedConfigs")?.value;
      if (!name){ recipeStatus("No config selected to delete.", "warn"); return; }
      if (!confirm(`Delete config "${name}"?`)) return;
      const configs = readConfigs();
      delete configs[name];
      if (!writeConfigs(configs)){
        recipeStatus(`Could not delete "${name}". Browser storage is unavailable or full.`, "bad");
        return;
      }
      refreshConfigDropdown();
      recipeStatus(`Deleted "${name}"`, "ok");
      lineSync?.notifySavedSetupDelete(name);
    }

    async function copyTextToClipboard(text){
      try{ await navigator.clipboard.writeText(text); return true; }
      catch(e){
        try{
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          return true;
        }catch(e2){ return false; }
      }
    }

    async function exportSelectedConfig(){
      const name = $("savedConfigs")?.value || normalizeConfigName($("configName")?.value);
      if (!name){ recipeStatus("Select a config (or type a name) to export.", "warn"); return; }
      const configs = readConfigs();
      const payload = configs[name] || snapshotPayload();
      const wrapper = { name, exportedAt: new Date().toISOString(), version: APP_VERSION, payload };
      const ok = await copyTextToClipboard(JSON.stringify(wrapper, null, 2));
      recipeStatus(ok ? `Copied JSON for "${name}" to clipboard.` : "Could not copy to clipboard.", ok ? "ok" : "warn");
    }

    function showImportUI(show){
      const area = $("importArea");
      if (!area) return;
      area.classList.toggle("hide", !show);
      if (show) $("importJson")?.focus();
    }
    function doImport(){
      const raw = $("importJson")?.value?.trim() || "";
      if (!raw){ recipeStatus("Paste JSON first.", "warn"); return; }
      let obj;
      try{ obj = JSON.parse(raw); }
      catch(e){ recipeStatus("Invalid JSON.", "bad"); return; }

      let name = normalizeConfigName(obj?.name);
      let payload = obj?.payload && typeof obj.payload === "object" ? obj.payload : obj;

      const payloadResult = validation.validateConfigPayload(payload);
      if (!payloadResult.valid){
        const details = payloadResult.errors.slice(0, 3).join(" ");
        const more = payloadResult.errors.length > 3
          ? ` (${payloadResult.errors.length - 3} more issue(s))`
          : "";
        recipeStatus(`Malformed configuration: ${details}${more}`, "bad");
        return;
      }

      if (!name) name = normalizeConfigName(prompt("Name for this imported config:", "Imported config") || "");
      if (!name){ recipeStatus("Import canceled (no name).", "warn"); return; }

      const configs = readConfigs();
      configs[name] = payload;
      if (!writeConfigs(configs)){
        recipeStatus(`Could not import "${name}". Browser storage is unavailable or full.`, "bad");
        return;
      }
      refreshConfigDropdown(name);
      const cn = $("configName"); if (cn) cn.value = name;

      const loadNow = confirm(`Imported "${name}". Load it now? (This will overwrite current inputs)`);
      if (loadNow){
        applyPayload(payload, {rebuildUI:true});
        saveSession();
        notifyActiveJobMutation({ immediate: true, kind: "load-imported-setup" });
      }

      showImportUI(false);
      const ij = $("importJson"); if (ij) ij.value = "";
      recipeStatus(`Imported config: "${name}"`, "ok");
      lineSync?.notifySavedSetupUpsert(name, payload);
    }

    function weightId(layerName, hi){ return `w_${layerName}_${hi}`; }
    function computedWeightId(layerName, hi){ return `cw_${layerName}_${hi}`; }
    function mobileSummaryWeightId(layerName, hi){ return `msw_${layerName}_${hi}`; }
    function desktopSummaryWeightId(layerName, hi){ return `dsw_${layerName}_${hi}`; }
    function mobileSummaryHeightId(layerName, hi){ return `msh_${layerName}_${hi}`; }
    function desktopSummaryHeightId(layerName, hi){ return `dsh_${layerName}_${hi}`; }
    function smartBadgeId(layerName, hi){ return `sm_${layerName}_${hi}`; }
    function hopperNameId(layerName, hi){ return `hn_${layerName}_${hi}`; }
    function hopperPositionLabel(hi){
      return window.PolynLineIdentity?.hopperPositionLabel(hi, lineSync?.getState?.()) || String(hi + 1);
    }

    // The one place Smart Hoppers geometry mode is resolved from the
    // connected line - rendering, editing, and calculation all call this
    // rather than checking a line number themselves, so they can never
    // disagree about which geometry method applies.
    function currentSmartHopperGeometryMode(){
      return window.PolynLineIdentity?.getSmartHopperGeometryModeForSync(lineSync?.getState?.()) ?? null;
    }

    function setWorkspaceHopperCircumference(value){
      state.hopperCircumference = clampNum(value);
      // Keep legacy per-hopper fields aligned for profiles/session payloads
      // created by older versions. Smart Hopper calculation reads only the
      // shared workspace value.
      state.layers.forEach(layer=>layer.hoppers.forEach(hopper=>{ hopper.circumference = state.hopperCircumference; }));
    }

    function renderMobileWeightsArea(area){
      const previousProfilesSheet=$("mobileWeightProfilesSheet");
      if(previousProfilesSheet){
        if(previousProfilesSheet.open) previousProfilesSheet.close("rerender");
        previousProfilesSheet.remove();
      }
      const selected = new Set();
      const cellRefs = new Map();
      let bulkMode = false;
      let visualMode = true;
      const geometryMode = currentSmartHopperGeometryMode();
      // Keep the compact readout honest: geometry is an editing/display
      // affordance of Smart Hoppers, not an empty second measurement when
      // operators are working with manual weights.
      area.dataset.smartHoppers = String(state.smartHoppersEnabled);

      const controls = document.createElement("div");
      controls.className = "mobileWeightsControls";

      const controlRail = document.createElement("div");
      controlRail.className = "mobileWeightsControlRail";

      const smartControl = document.createElement("div");
      smartControl.className = "mobileWeightsSmartControl";
      if (geometryMode === null){
        // No identified line - Smart Hoppers can't be presented as usable
        // (it has no geometry method to compute from), so this shows a
        // neutral informational state instead of a working toggle. Manual
        // Receiver Hopper Weights keep working normally either way.
        smartControl.classList.add("unavailable");
        const smartCopy = document.createElement("div");
        smartCopy.innerHTML = '<strong>Smart Hoppers</strong><small>Join a workspace to enable Smart Hoppers.</small>';
        smartControl.appendChild(smartCopy);
      } else {
        const smartCopy = document.createElement("div");
        smartCopy.innerHTML = '<strong>Smart Hoppers</strong><small>Calculate capacity · <span class="smartHopperState" data-toggle-state-for="smartHoppersToggle" aria-live="polite">Disabled</span></small>';
        const smartToggle = document.createElement("div");
        smartToggle.id = "smartHoppersToggle";
        smartToggle.className = "toggle";
        smartToggle.setAttribute("role", "switch");
        smartToggle.setAttribute("tabindex", "0");
        smartToggle.setAttribute("aria-label", "Enable Smart Hoppers");
        smartToggle.title = geometryMode === "volume"
          ? "Smart Hoppers: compute weight from hopper usable volume and resin density when known"
          : "Smart Hoppers: compute weight from shared circumference, hopper height, and resin density when known";
        smartToggle.innerHTML = '<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M7 4h14l3 5v13l-4 3H8l-4-3V9z"/><path d="M8 16h12v6H8z"/></svg>';
        smartControl.append(smartCopy, smartToggle);
      }
      controlRail.appendChild(smartControl);

      if (state.smartHoppersEnabled && geometryMode === "cylindrical"){
        const circumferenceLabel = document.createElement("label");
        circumferenceLabel.className = "mobileSharedCircumference";
        circumferenceLabel.innerHTML = "<span>Circumference</span><small>in</small>";
        const circumferenceInput = document.createElement("input");
        circumferenceInput.id = "mobileSharedCircumference";
        circumferenceInput.type = "text";
        circumferenceInput.inputMode = "decimal";
        circumferenceInput.placeholder = "0";
        circumferenceInput.value = String(clampNum(state.hopperCircumference));
        circumferenceInput.setAttribute("aria-label", "Shared hopper circumference in inches, applied to every hopper");
        circumferenceLabel.appendChild(circumferenceInput);
        controlRail.appendChild(circumferenceLabel);
        circumferenceInput.addEventListener("input", event=>{
          const accepted = acceptNumericInput(
            event.target,
            { min: 0, label: "Shared hopper circumference" },
            value=>setWorkspaceHopperCircumference(value)
          );
          if (!accepted) return;
          validateAndCompute({ sync: true });
          saveSession();
        });
      }

      controls.appendChild(controlRail);

      const viewToggle = document.createElement("div");
      viewToggle.className = "mobileWeightsViewToggle";
      viewToggle.innerHTML = '<span>View</span><button type="button" data-button-kind="toggle" data-button-size="small" data-weight-view="visual" class="active">Summary</button><button type="button" data-button-kind="toggle" data-button-size="small" data-weight-view="edit">Edit</button>';
      controls.appendChild(viewToggle);
      area.appendChild(controls);

      const matrix = document.createElement("div");
      matrix.className = "mobileWeightsMatrix";
      matrix.style.setProperty("--mobile-weight-layer-count", String(state.layers.length));
      state.layers.forEach(L=>{
        const column = document.createElement("section");
        column.className = "mobileWeightsLayer";
        for (let hi=0; hi<HOPPERS_PER_LAYER; hi++){
          const key = `${L.name}:${hi}`;
          const hopper = L.hoppers[hi];
          const cell = document.createElement("div");
          cell.className = "mobileWeightCell";
          cell.setAttribute("role", "gridcell");
          cell.setAttribute("aria-selected", "false");
          cell.tabIndex = -1;
          const label = document.createElement("span");
          label.className = "mobileWeightCellLabel";
          label.textContent = hopperBadgeLabel(L.name, hi);
          cell.appendChild(label);

          const valueFields = document.createElement("div");
          valueFields.className = "mobileWeightValueFields";
          const visualReadout = document.createElement("div");
          visualReadout.className = "mobileWeightVisualReadout";
          const geometrySummaryMarkup = geometryMode === "volume"
            ? `<b id="${mobileSummaryHeightId(L.name, hi)}"><span>${clampNum(hopper.usableGallons)}</span><small>gal</small></b>`
            : geometryMode === "cylindrical"
              ? `<b id="${mobileSummaryHeightId(L.name, hi)}"><span>${clampNum(hopper.usableHeight)}</span><small>in</small></b>`
              : "";
          visualReadout.innerHTML = `
            <span class="mobileWeightVisualValues"><b id="${mobileSummaryWeightId(L.name, hi)}" class="mobileWeightSummaryWeight"><span>${clampNum(hopper.weight)}</span><small>lb</small></b>${state.smartHoppersEnabled ? geometrySummaryMarkup : ""}</span>`;
          const summaryWeight = visualReadout.querySelector(".mobileWeightSummaryWeight");
          const makeValueField = (shortLabel, value, ariaLabel, onValue)=>{
            const wrap = document.createElement("label");
            wrap.className = "mobileWeightValueField";
            const caption = document.createElement("span");
            caption.textContent = shortLabel;
            const input = document.createElement("input");
            input.type = "text";
            input.inputMode = "decimal";
            input.placeholder = "0";
            input.value = String(clampNum(value));
            input.setAttribute("aria-label", ariaLabel);
            // This render path only runs on touch (renderWeightsArea splits
            // on isDesktopLayout()), where typing into a hopper-sized cell
            // never felt right. The field stays in the DOM as the value
            // carrier bulk apply writes through, but it is never presented
            // or focusable - the read-only readout below is what shows, and
            // all editing happens in the bulk bar.
            input.disabled = true;
            input.tabIndex = -1;
            wrap.append(caption, input);
            input.addEventListener("input", event=>{
              const accepted = acceptNumericInput(event.target, { min: 0, label: ariaLabel }, onValue);
              if (!accepted) return;
              validateAndCompute({ sync: true });
              saveSession();
            });
            valueFields.appendChild(wrap);
            return input;
          };
          const weightInput = makeValueField("W", hopper.weight, `${hopperBadgeLabel(L.name, hi)} manual weight in pounds`, value=>{
            hopper.weight = value;
            summaryWeight.querySelector("span").textContent = value;
            summaryWeight.classList.remove("smart");
            summaryWeight.removeAttribute("title");
          });
          let heightInput = null;
          if (state.smartHoppersEnabled && geometryMode === "volume"){
            // Summary readout is kept live by refreshSmartHopperState
            // (called from validateAndCompute right after this), reading
            // the same canonical hopper.usableGallons this sets - not a
            // second, positionally-addressed update here.
            heightInput = makeValueField("G", hopper.usableGallons, `${hopperBadgeLabel(L.name, hi)} usable volume in gallons`, value=>{ hopper.usableGallons = value; });
          } else if (state.smartHoppersEnabled && geometryMode === "cylindrical"){
            // Summary height is kept live by refreshSmartHopperState (called
            // from validateAndCompute right after this), reading the same
            // canonical hopper.usableHeight this sets - not a second,
            // positionally-addressed update here.
            heightInput = makeValueField("H", hopper.usableHeight, `${hopperBadgeLabel(L.name, hi)} usable height in inches`, value=>{ hopper.usableHeight = value; });
          }
          cell.appendChild(valueFields);
          cell.appendChild(visualReadout);
          column.appendChild(cell);
          cellRefs.set(key, { cell, weightInput, heightInput, hopper, hopperLabel: hopperBadgeLabel(L.name, hi) });

          const toggleCellSelection = ()=>{
            selected.has(key) ? selected.delete(key) : selected.add(key);
            updateSelectionUI();
          };
          cell.addEventListener("click", event=>{
            if (!bulkMode || event.target.closest("input")) return;
            toggleCellSelection();
          });
          cell.addEventListener("keydown", event=>{
            if (!bulkMode || !["Enter", " "].includes(event.key)) return;
            event.preventDefault();
            toggleCellSelection();
          });
        }
        matrix.appendChild(column);
      });
      // Receiver weight profiles is now a single icon-only trigger in the
      // tab-row header cluster (#recipeHeaderActions), beside the
      // Summary/Edit pencil - not a full-width bar below the matrix. It
      // opens the same modal sheet as before. Bulk edit is gone as a
      // separate mode (Edit view *is* bulk edit, as on desktop and Recipe),
      // so nothing else needs a home down here.
      const profilesAction = document.createElement("button");
      profilesAction.type = "button";
      profilesAction.id = "mobileWeightProfilesButton";
      profilesAction.className = "recipeHeaderMobileAction mobileWeightsProfilesAction";
      profilesAction.setAttribute("aria-expanded", "false");
      profilesAction.setAttribute("aria-label", "Open receiver weight profiles");
      profilesAction.innerHTML = '<svg class="recipeActionIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H16"/><rect x="8" y="3" width="8" height="4" rx="1.2"/><path d="M8.5 11.5h7M8.5 15.5h5"/></svg>';
      const weightsHeaderActions = $("recipeHeaderActions");
      if (weightsHeaderActions){
        // Sole owner of this slot on the Weights page - Scan/Load are
        // Recipe-only. replaceChildren covers both a page switch (already
        // cleared by renderSplitsArea) and a direct rebuild (Smart Hoppers).
        weightsHeaderActions.replaceChildren(profilesAction);
        weightsHeaderActions.hidden = false;
      }

      const bulkBar = document.createElement("div");
      bulkBar.id = "mobileWeightsBulkBar";
      bulkBar.className = `mobileWeightsBulkBar${state.smartHoppersEnabled && geometryMode !== null ? " has-geometry" : ""}`;
      bulkBar.hidden = true;
      bulkBar.innerHTML = `
        <div class="mobileWeightsBulkEditRow">
          <label><span>Weight</span><input id="mobileBulkWeight" type="text" inputmode="decimal" placeholder="No change" /></label>
          ${state.smartHoppersEnabled && geometryMode === "volume" ? '<label><span>Volume</span><input id="mobileBulkHeight" type="text" inputmode="decimal" placeholder="No change" /></label>' : ""}
          ${state.smartHoppersEnabled && geometryMode === "cylindrical" ? '<label><span>Height</span><input id="mobileBulkHeight" type="text" inputmode="decimal" placeholder="No change" /></label>' : ""}
          <button id="applyMobileBulkWeights" type="button" data-button-kind="action" data-button-variant="primary" data-button-size="small" disabled>Apply</button>
        </div>
        <div class="mobileWeightsBulkToolbar" role="group" aria-label="Weight editing actions">
          <button id="clearMobileWeightSelection" type="button" data-button-kind="icon" data-button-size="small" aria-label="Clear selection" title="Clear selection"><svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="11" height="11" rx="1"/><path d="m14 14 6 6m0-6-6 6"/></svg></button>
        </div>
        <span id="mobileWeightSelectionStatus" class="srOnly" role="status">No hoppers selected</span>
      `;
      const selectionHint = document.createElement("div");
      selectionHint.className = "mobileWeightsSelectionHint";
      selectionHint.setAttribute("aria-live", "polite");
      selectionHint.textContent = "TAP a hopper to edit · 0 selected";
      // Edit controls sit in the same above-matrix slot as Current/Next.
      // The understated count belongs with the matrix, not in that toolbar.
      area.append(bulkBar, matrix, selectionHint);

      const applyButton = bulkBar.querySelector("#applyMobileBulkWeights");
      const selectionStatus = bulkBar.querySelector("#mobileWeightSelectionStatus");
      const bulkWeight = bulkBar.querySelector("#mobileBulkWeight");
      const bulkHeight = bulkBar.querySelector("#mobileBulkHeight");

      function updateSelectionUI(message){
        cellRefs.forEach((ref,key)=>{
          const isSelected = selected.has(key);
          ref.cell.classList.toggle("selected", isSelected);
          ref.cell.setAttribute("aria-selected",String(isSelected));
          ref.cell.setAttribute("aria-label",`${isSelected ? "Selected " : ""}${ref.hopperLabel} receiver hopper`);
        });
        const optionalInputs = [bulkWeight, bulkHeight].filter(Boolean);
        const hasValue = optionalInputs.some(input=>input.value.trim() !== "");
        const valuesAreValid = optionalInputs.every(input=>!input.value.trim() || validation.validateNumber(input.value, { min:0 }).valid);
        applyButton.disabled = selected.size === 0 || !hasValue || !valuesAreValid;
        selectionStatus.textContent = message || (selected.size ? `${selected.size} selected` : "No hoppers selected");
        selectionHint.textContent = `TAP a hopper to edit · ${selected.size} selected`;
      }

      function setMobileWeightBulkMode(enabled){
        bulkMode = !!enabled;
        weightsBulkModeActive = bulkMode;
        area.dataset.mobileBulkMode = String(bulkMode);
        bulkBar.hidden = !bulkMode;
        cellRefs.forEach(ref=>{ ref.cell.tabIndex=bulkMode ? 0 : -1; });
        if (!bulkMode){
          selected.clear();
          updateSelectionUI();
        }
      }
      // Leaving Edit is the way out, matching Recipe and the desktop grid.
      exitWeightsBulkModeFn = () => setMobileWeightView("visual");

      function setMobileWeightView(mode){
        visualMode = mode === "visual";
        weightsViewMode = visualMode ? "summary" : "edit";
        area.dataset.mobileWeightView = visualMode ? "visual" : "edit";
        // Edit *is* bulk edit: selection and the bulk bar come with the view
        // rather than from a second toggle of their own.
        setMobileWeightBulkMode(!visualMode);
        viewToggle.querySelectorAll("button").forEach(button=>{
          const active = button.dataset.weightView === (visualMode ? "visual" : "edit");
          button.classList.toggle("active", active);
          button.classList.toggle("primary", active);
          button.classList.toggle("actionRail", active);
          button.classList.toggle("secondary", !active);
          button.setAttribute("aria-pressed", String(active));
        });
        const touchToggle = viewToggle.querySelector('[data-weight-view="edit"]');
        if (touchToggle){
          touchToggle.textContent = visualMode ? "Edit" : "Done";
          touchToggle.setAttribute("aria-label", visualMode ? "Edit hopper weights" : "Done editing hopper weights");
        }
      }

      viewToggle.addEventListener("click", event=>{
        const button = event.target.closest("button[data-weight-view]");
        if (button) setMobileWeightView(visualMode ? "edit" : "visual");
      });
      bulkBar.querySelector("#clearMobileWeightSelection").addEventListener("click", ()=>{
        selected.clear();
        updateSelectionUI();
      });
      [bulkWeight, bulkHeight].filter(Boolean).forEach(input=>input.addEventListener("input", ()=>updateSelectionUI()));
      const profilesSheet=ensureMobileWeightProfilesSheet(profilesAction);
      profilesAction.addEventListener("click",()=>{
        const opening=!profilesSheet.open;
        if(opening){
          document.querySelectorAll(".mobileSavedRecipesSheet[open]").forEach(sheet=>{ if(sheet!==profilesSheet) sheet.close("replace"); });
          profilesSheet.showModal();
          mobileWeightProfilesOpen=true;
          profilesAction.setAttribute("aria-expanded","true");
          renderSetupWeightProfiles(lineSync?.getState?.()||{});
          profilesSheet.focus({preventScroll:true});
        }else{
          profilesSheet.close("close");
        }
      });
      applyButton.addEventListener("click", ()=>{
        const readOptional = (input, label)=>{
          if (!input || !input.value.trim()) return { valid:true, value:null };
          const result = validation.validateNumber(input.value, { min:0, label });
          input.setCustomValidity(result.valid ? "" : result.message);
          input.setAttribute("aria-invalid", String(!result.valid));
          input.title = result.valid ? "" : result.message;
          return result;
        };
        const weightResult = readOptional(bulkWeight, "Bulk weight");
        const heightResult = readOptional(bulkHeight, "Bulk height");
        if (!weightResult.valid || !heightResult.valid) return;
        if (weightResult.value === null && heightResult.value === null){
          selectionStatus.textContent = "Enter a weight or height to apply";
          return;
        }
        selected.forEach(key=>{
          const ref = cellRefs.get(key);
          if (!ref) return;
          if (weightResult.value !== null){
            ref.hopper.weight = weightResult.value;
            ref.weightInput.value = String(weightResult.value);
          }
          // The bulk height field only exists when Smart Hoppers is on with a
          // resolved geometry mode, so a non-null value already implies it
          // applies - gate on the mode itself rather than on the per-cell
          // input, which is now an always-present hidden value carrier.
          if (heightResult.value !== null && geometryMode !== null){
            if (geometryMode === "volume") ref.hopper.usableGallons = heightResult.value;
            else ref.hopper.usableHeight = heightResult.value;
            if (ref.heightInput) ref.heightInput.value = String(heightResult.value);
          }
        });
        validateAndCompute({ sync:true });
        saveSession();
        updateSelectionUI("Bulk values applied");
      });

      // Reapply the persisted view (not a hardcoded Summary) so a render
      // triggered by Smart Hoppers, a profile load or a layer change keeps
      // the operator where they were.
      setMobileWeightView(weightsViewMode === "edit" ? "edit" : "visual");
      hookToggle(
        "smartHoppersToggle",
        ()=> !!state.smartHoppersEnabled,
        value=>{ state.smartHoppersEnabled = !!value; renderWeightsArea(); }
      );
      refreshSmartHopperState();
    }

    function placeSetupWeightProfiles(){
      const weightsBlock = $("weightsBlock");
      const profilesBlock = $("setupWeightProfilesBlock");
      const setupSection = weightsBlock?.closest(".setupSection");
      if (!weightsBlock || !profilesBlock || !setupSection) return;
      if (!isDesktopLayout()){
        return;
      }
      // The Recipe Book owns this node while it is the active page (see
      // renderSplitsArea) - both saved configuration types live there
      // together now. Reclaiming it here would tear it back out mid-render.
      if (isSavedRecipesPage()) return;
      if (profilesBlock.parentElement !== setupSection) weightsBlock.after(profilesBlock);
    }

    // Weight renderers own the behavior of their Summary/Edit control, but
    // Recipe owns where page-level view controls are presented: on the
    // Weights page that control belongs in #recipeHeaderControls instead of
    // floating above the grid. renderWeightsArea() rebuilds a brand new
    // toggle element every time it runs (Smart Hoppers, circumference, and a
    // handful of other inputs all call it directly, not just Recipe's own
    // page-switch path), so the relocation has to happen on every rebuild
    // here rather than once in the caller - otherwise a direct rebuild
    // leaves the freshly created toggle sitting in #weightsArea while a
    // stale, no-longer-wired one is still parked in the header, silently
    // dead to clicks.
    function placeWeightsViewToggleForPage(){
      $("recipeHeaderControls")?.querySelector(".weightsHeaderViewToggle")?.remove();
      if (!isWeightsPage()) return;
      const toggle = $("weightsArea")?.querySelector(".desktopWeightsViewToggle, .mobileWeightsViewToggle");
      if (!toggle) return;
      toggle.classList.add("weightsHeaderViewToggle", "recipeViewToggle");
      $("recipeHeaderControls")?.prepend(toggle);
    }

    function renderWeightsArea(){
      const area = $("weightsArea");
      if (!area) return;
      // Desktop temporarily places the shared Weight Profiles element inside
      // this area so it can behave like Recipe's attached utility panels.
      // Preserve that real DOM node before rebuilding the weights grid; an
      // innerHTML clear would otherwise detach it permanently on the next
      // reactive render and leave its tab with no panel to reveal.
      const existingProfilesPanel = $("setupWeightProfilesBlock");
      if (existingProfilesPanel?.parentElement === area) $("weightsBlock")?.after(existingProfilesPanel);
      area.innerHTML = "";
      // Weights follows Recipe's reworked boundary: the wide grid serves
      // every width above the compact-mobile breakpoint, tablet included,
      // so a tablet does not get the new Recipe grid on one page and the
      // phone weights UI on the next. Only compact mobile keeps its own
      // renderer.
      if (layoutModeQueries.compactRecipe.matches){
        renderMobileWeightsArea(area);
        placeSetupWeightProfiles();
        placeWeightsViewToggleForPage();
        return;
      }
      const previousProfilesSheet = $("mobileWeightProfilesSheet");
      if (previousProfilesSheet){
        if (previousProfilesSheet.open) previousProfilesSheet.close("rerender");
        previousProfilesSheet.remove();
      }
      placeSetupWeightProfiles();
      const selected = new Set();
      const cellRefs = new Map();
      const columnSelectors = new Map();
      const rowSelectors = new Map();
      // Always live, like the reworked Recipe grid: every weight field is
      // typeable on arrival and the selection alone raises the bulk bar, so
      // "edit" is the only view this surface has left.
      let desktopBulkMode = true;
      let desktopProfilesOpen = false;
      let desktopWeightView = "edit";
      const geometryMode = currentSmartHopperGeometryMode();
      // Lets the grid reserve row height for the per-cell Smart Hoppers
      // computed-weight readout (shown by refreshSmartHopperState) so cells
      // stay aligned whether or not a given hopper resolves a computed value.
      area.dataset.smartHoppers = String(state.smartHoppersEnabled);

      function toggleSelection(keys){
        const select = keys.some(key=>!selected.has(key));
        keys.forEach(key=> select ? selected.add(key) : selected.delete(key));
        updateSelectionUI();
      }

      // Edit view's own toolbar: select hoppers (click cells, or Select
      // all/a row/column header) then either type a single cell's field
      // directly or set many at once here. One consolidated "Edit" mode
      // replaces the old separate View:Edit / Bulk edit split - Summary is
      // the read-only glance, Edit is the whole change workflow, whichever
      // scale it's used at. No numbered steps or a "Done" button: Select
      // all/Clear selection cover the workflow, and switching View back to
      // Summary is the exit.
      const toolbar = document.createElement("div");
      toolbar.id = "desktopWeightsBulkContext";
      toolbar.className = "weightsBulkBar desktopWeightsBulkContext";
      // Always present on the reworked grid, matching the Recipe grid's own
      // toolbar. Smart Hoppers and the shared circumference live in the
      // header pill instead (see the relocation below) - beside where
      // Current/Next put Promote / Load Current / Print - which keeps this
      // row short enough to carry the "N selected · Clear" status.
      toolbar.hidden = false;
      toolbar.innerHTML = `
        <div class="weightsBulkFieldsRow">
          <label class="weightsBulkField" for="bulkWeight">
            <span>Weight</span>
            <span class="weightsInputWithUnit">
              <input id="bulkWeight" type="text" inputmode="decimal" placeholder="No change" />
              <span>lb</span>
            </span>
          </label>
          ${state.smartHoppersEnabled && geometryMode === "volume" ? '<label class="weightsBulkField" for="bulkHeight"><span>Volume</span><span class="weightsInputWithUnit"><input id="bulkHeight" type="text" inputmode="decimal" placeholder="No change" /><span>gal</span></span></label>' : ""}
          ${state.smartHoppersEnabled && geometryMode === "cylindrical" ? '<label class="weightsBulkField" for="bulkHeight"><span>Height</span><span class="weightsInputWithUnit"><input id="bulkHeight" type="text" inputmode="decimal" placeholder="No change" /><span>in</span></span></label>' : ""}
          <button id="applyBulkWeight" class="secondary" type="button" disabled>Apply</button>
          <div class="weightsBulkActions">
            <div id="weightSelectionStatus" class="tiny weightsSelectionStatus" role="status" aria-live="polite">No hoppers selected</div>
            <button id="clearWeightSelection" type="button" class="bulkTextAction">Clear</button>
          </div>
        </div>
      `;

      const desktopControls = document.createElement("div");
      desktopControls.className = "desktopWeightsControls";
      const desktopSmartControlMarkup = geometryMode === null
        // No identified line - Smart Hoppers can't be presented as usable
        // (it has no geometry method to compute from), so this shows a
        // neutral informational state instead of a working toggle. Manual
        // Receiver Hopper Weights keep working normally either way.
        ? '<div class="desktopWeightsSmartControl unavailable"><div><strong>Smart Hoppers</strong><small>Join a workspace to enable Smart Hoppers.</small></div></div>'
        : `<div class="desktopWeightsSmartControl"><div><strong>Smart Hoppers</strong><small>Resin-specific calculated capacity</small></div><span class="desktopSmartHopperState" data-toggle-state-for="smartHoppersToggle" aria-live="polite">Disabled</span><div id="smartHoppersToggle" class="toggle" role="switch" tabindex="0" title="Smart Hoppers: compute weight from ${geometryMode === "volume" ? "hopper usable volume" : "hopper geometry"} and resin density when known"></div></div>`;
      // Match the mobile weight panel: circumference is part of the Smart
      // Hopper workflow, not a manual-weight field. Keeping it out of the
      // DOM while Smart Hoppers is off also leaves the desktop controls and
      // matrix strictly weight-only.
      const desktopCircumferenceMarkup = state.smartHoppersEnabled && geometryMode === "cylindrical"
        ? `<label class="desktopSharedCircumference"><span>Circumference</span><span class="weightsInputWithUnit"><input id="desktopSharedCircumference" type="text" inputmode="decimal" placeholder="0" value="${clampNum(state.hopperCircumference)}" /><span>in</span></span></label>`
        : "";
      desktopControls.innerHTML = `
        ${desktopSmartControlMarkup}
        ${desktopCircumferenceMarkup}
        <div class="desktopWeightsViewToggle" role="group" aria-label="Receiver hopper weight view"><span>View</span><button class="active" type="button" data-weight-view="summary">Summary</button><button type="button" data-weight-view="edit">Edit</button></div>
      `;
      const desktopViewToggle = desktopControls.querySelector(".desktopWeightsViewToggle");
      const circumferenceInput = desktopControls.querySelector("#desktopSharedCircumference");
      circumferenceInput?.addEventListener("input", event=>{
        const accepted = acceptNumericInput(event.target, { min: 0, label: "Shared hopper circumference" }, setWorkspaceHopperCircumference);
        if (!accepted) return;
        validateAndCompute({ sync: true });
        saveSession();
      });

      const scroll = document.createElement("div");
      scroll.className = "weightsMatrixScroll";
      const frame = document.createElement("div");
      frame.className = "weightsMatrixFrame";
      const table = document.createElement("table");
      table.className = "weightsMatrix";

      const thead = document.createElement("thead");
      const headerRow = document.createElement("tr");
      const corner = document.createElement("th");
      corner.scope = "col";
      corner.className = "weightsRowCorner";
      // Transposed, the first column names layers and the header row names
      // hopper positions - the gutter corner keeps its caption. Smart
      // Hoppers and the shared circumference move into the header pill,
      // where Current/Next put Promote / Load Current / Print - that frees
      // enough room in the bulk toolbar for the "N selected · Clear" status.
      // hookToggle still drives the same #smartHoppersToggle element, moved
      // not rebuilt, so its wiring is untouched.
      corner.textContent = "Layer";
      const smartToggleEl = desktopControls.querySelector("#smartHoppersToggle");
      const smartStateEl = desktopControls.querySelector(".desktopSmartHopperState");
      const circumferenceLabel = desktopControls.querySelector(".desktopSharedCircumference");
      const headerActions = $("recipeHeaderActions");
      if (headerActions){
        // renderWeightsArea also runs on its own (Smart Hoppers toggle,
        // circumference input, layer change) without renderSplitsArea
        // clearing this first, so wipe it here every time.
        headerActions.replaceChildren();
        headerActions.hidden = false;
        const smartField = document.createElement("span");
        smartField.className = "weightsHeaderSmart";
        if (smartToggleEl){
          const smartLabel = document.createElement("span");
          smartLabel.className = "weightsHeaderSmartLabel";
          smartLabel.textContent = "Smart Hoppers";
          smartField.appendChild(smartLabel);
          if (smartStateEl){ smartStateEl.classList.add("srOnly"); smartField.appendChild(smartStateEl); }
          smartField.appendChild(smartToggleEl);
        } else {
          // No identified line - Smart Hoppers has no geometry to compute
          // from. A muted, non-interactive marker keeps its place.
          smartField.classList.add("unavailable");
          smartField.textContent = "Smart Hoppers · unavailable";
        }
        // Circumference leads, the Smart Hoppers toggle trails. The pill is
        // right-aligned, and circumference only exists in the DOM while Smart
        // Hoppers is on - keeping the toggle last pins it to the right edge
        // so it doesn't jump left when enabling reveals the circumference.
        if (circumferenceLabel){
          circumferenceLabel.classList.add("weightsHeaderCircumference");
          headerActions.appendChild(circumferenceLabel);
        }
        headerActions.appendChild(smartField);
        desktopControls.querySelector(".desktopWeightsSmartControl")?.remove();
      }
      headerRow.appendChild(corner);
      const tbody = document.createElement("tbody");
      // Same transposition as the Recipe grid, built from the same kind of
      // shared builders: a layer is a row, a hopper position is a column.
      function buildWeightsLayerHeader(L){
        const th = document.createElement("th");
        th.scope = "row";
        th.className = "weightsLayerHeader";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "weightsSelectHeader";
        button.textContent = L.name;
        button.setAttribute("aria-label", `Select or clear all Layer ${L.name} hoppers`);
        button.title = `Select or clear all Layer ${L.name} hoppers`;
        button.setAttribute("aria-pressed", "false");
        button.addEventListener("click", ()=>{
          if (!desktopBulkMode) return;
          toggleSelection(Array.from({length:HOPPERS_PER_LAYER}, (_,hi)=>`${L.name}:${hi}`));
        });
        columnSelectors.set(L.name, button);
        th.appendChild(button);
        return th;
      }

      function buildWeightsPositionHeader(hi){
        const rowHeader = document.createElement("th");
        rowHeader.scope = "col";
        const rowButton = document.createElement("button");
        rowButton.type = "button";
        rowButton.className = "weightsSelectHeader mono";
        rowButton.textContent = hopperPositionLabel(hi);
        rowButton.title = `Select or clear hopper ${hopperPositionLabel(hi)} across all layers`;
        rowButton.setAttribute("aria-label", `Select hopper ${hopperPositionLabel(hi)} across all layers`);
        rowButton.setAttribute("aria-pressed", "false");
        rowButton.addEventListener("click", ()=>{
          if (!desktopBulkMode) return;
          toggleSelection(state.layers.map(L=>`${L.name}:${hi}`));
        });
        rowSelectors.set(hi, rowButton);
        rowHeader.appendChild(rowButton);
        return rowHeader;
      }

      function buildWeightsCell(L, hi){
          const key = `${L.name}:${hi}`;
          const id = weightId(L.name, hi);
          const td = document.createElement("td");
          td.className = "weightsMatrixCell";
          const cellRow = document.createElement("div");
          cellRow.className = "weightsCellRow";

          const selector = document.createElement("input");
          selector.type = "checkbox";
          selector.className = "weightsCellSelector";
          selector.setAttribute("aria-label", `Select ${hopperBadgeLabel(L.name, hi)}`);

          const fieldWrap = document.createElement("span");
          fieldWrap.className = "weightsInputWithUnit";
          const input = document.createElement("input");
          input.id = id;
          input.type = "text";
          input.inputMode = "decimal";
          input.placeholder = "0";
          input.value = String(clampNum(L.hoppers[hi].weight));
          input.setAttribute("aria-label", `${hopperBadgeLabel(L.name, hi)} weight in pounds`);
          const unit = document.createElement("span");
          unit.textContent = "lb";
          fieldWrap.append(input, unit);
          cellRow.append(selector, fieldWrap);

          const visualReadout = document.createElement("div");
          visualReadout.className = "desktopWeightVisualReadout";
          const initialSmartWeight = smartHopperComputation(L.hoppers[hi]);
          const initialSummaryWeight = initialSmartWeight ? Math.round(initialSmartWeight.value) : clampNum(L.hoppers[hi].weight);
          const desktopGeometrySummaryMarkup = state.smartHoppersEnabled && geometryMode === "volume"
            ? `<b id="${desktopSummaryHeightId(L.name, hi)}"><span>${clampNum(L.hoppers[hi].usableGallons)}</span><small>gal</small></b>`
            : state.smartHoppersEnabled && geometryMode === "cylindrical"
              ? `<b id="${desktopSummaryHeightId(L.name, hi)}"><span>${clampNum(L.hoppers[hi].usableHeight)}</span><small>in</small></b>`
              : "";
          const desktopGeometryEditMarkup = state.smartHoppersEnabled && geometryMode === "volume"
            ? `<label><input class="desktopVisualHeight" type="text" inputmode="decimal" value="${clampNum(L.hoppers[hi].usableGallons)}" aria-label="${hopperBadgeLabel(L.name, hi)} usable volume in gallons"/><small>Volume (gal)</small></label>`
            : state.smartHoppersEnabled && geometryMode === "cylindrical"
              ? `<label><input class="desktopVisualHeight" type="text" inputmode="decimal" value="${clampNum(L.hoppers[hi].usableHeight)}" aria-label="${hopperBadgeLabel(L.name, hi)} usable height in inches"/><small>Height (in)</small></label>`
              : "";
          visualReadout.innerHTML = `
            <span class="desktopWeightVisualId">${hopperBadgeLabel(L.name, hi)}</span>
            <span class="desktopWeightVisualValues">
              <span class="desktopWeightSummaryValues">
                <b id="${desktopSummaryWeightId(L.name, hi)}" class="desktopWeightSummaryWeight${initialSmartWeight ? " smart" : ""}" aria-label="${hopperBadgeLabel(L.name, hi)} ${initialSmartWeight ? "Smart-calculated" : "manual"} weight, ${initialSummaryWeight} pounds"><span>${initialSummaryWeight}</span><small>lb</small></b>
                ${desktopGeometrySummaryMarkup}
              </span>
              <span class="desktopWeightEditFields">
                <label><input class="desktopVisualWeight" type="text" inputmode="decimal" value="${clampNum(L.hoppers[hi].weight)}" aria-label="${hopperBadgeLabel(L.name, hi)} manual weight in pounds"/><small>Weight (lb)</small></label>
                ${desktopGeometryEditMarkup}
              </span>
            </span>`;
          const visualWeightInput = visualReadout.querySelector(".desktopVisualWeight");
          const visualHeightInput = visualReadout.querySelector(".desktopVisualHeight");

          let geometryPopover = null;
          let computedWeight = null;
          if (state.smartHoppersEnabled && geometryMode !== null){
            const isVolume = geometryMode === "volume";
            geometryPopover = document.createElement("details");
            geometryPopover.className = "hopperGeometryPopover";
            geometryPopover.setAttribute("name", "hopperGeometry");
            const trigger = document.createElement("summary");
            trigger.className = "hopperGeometryTrigger";
            const geometryLabel = `Set ${hopperBadgeLabel(L.name, hi)} usable ${isVolume ? "volume" : "height"}`;
            trigger.setAttribute("aria-label", geometryLabel);
            trigger.title = geometryLabel;
            trigger.textContent = "🔧";
            const panel = document.createElement("div");
            panel.className = "hopperGeometryPanel";

            const heightLabel = document.createElement("label");
            const heightCaption = document.createElement("span");
            heightCaption.textContent = isVolume ? "Usable volume (gal)" : "Usable height (in)";
            const heightInput = document.createElement("input");
            heightInput.id = `gh_${L.name}_${hi}`;
            heightInput.type = "text";
            heightInput.inputMode = "decimal";
            heightInput.placeholder = "0";
            heightInput.value = String(clampNum(isVolume ? L.hoppers[hi].usableGallons : L.hoppers[hi].usableHeight));
            heightInput.setAttribute("aria-label", `${hopperBadgeLabel(L.name, hi)} usable ${isVolume ? "volume in gallons" : "height in inches"}`);
            heightLabel.append(heightCaption, heightInput);

            // Circumference is a workspace-wide physical setting above the
            // matrix (cylindrical mode only). The wrench deliberately
            // contains only this hopper's unique geometry value.
            panel.append(heightLabel);
            geometryPopover.append(trigger, panel);
            cellRow.appendChild(geometryPopover);

            // position:fixed, placed via JS on open - the matrix scrolls
            // inside an overflow:hidden frame, so a plain absolute panel
            // gets clipped for any hopper near the table's bottom/right
            // edge. Fixed positioning escapes that entirely; clamped to
            // the viewport so it never runs off-screen either.
            geometryPopover.addEventListener("toggle", ()=>{
              if (!geometryPopover.open) return;
              const rect = trigger.getBoundingClientRect();
              const panelWidth = panel.offsetWidth || 190;
              let left = rect.right - panelWidth;
              left = Math.max(8, Math.min(left, window.innerWidth - panelWidth - 8));
              let top = rect.bottom + 6;
              const panelHeight = panel.offsetHeight || 120;
              if (top + panelHeight > window.innerHeight - 8){
                top = rect.top - panelHeight - 6;
              }
              panel.style.left = `${left}px`;
              panel.style.top = `${Math.max(8, top)}px`;
            });

            heightInput.addEventListener("input",(e)=>{
              const accepted = acceptNumericInput(
                e.target,
                { min: 0, label: `${hopperBadgeLabel(L.name, hi)} usable ${isVolume ? "volume" : "height"}` },
                value => {
                  if (isVolume) L.hoppers[hi].usableGallons = value;
                  else L.hoppers[hi].usableHeight = value;
                  if (visualHeightInput) visualHeightInput.value = value;
                }
              );
              if (!accepted) return;
              validateAndCompute({ sync: true });
              saveSession();
            });
            // The smaller, non-interactive computed-weight readout - only
            // shown when this hopper's geometry + its assigned resin's known
            // density make a computed weight possible. Kept in sync by
            // refreshSmartHopperState() (called from
            // validateAndCompute, and once here for the initial render)
            // rather than a full re-render, so typing in this popover never
            // closes itself. Appended after .weightsCellRow below (not here)
            // so it visually sits underneath the weight field, not above it.
            computedWeight = document.createElement("div");
            computedWeight.id = computedWeightId(L.name, hi);
            computedWeight.className = "weightsComputedWeight";
            computedWeight.hidden = true;
          }

          td.appendChild(cellRow);
          td.appendChild(visualReadout);
          if (computedWeight) td.appendChild(computedWeight);

          cellRefs.set(key, { td, selector, input, visualWeightInput, visualHeightInput, layer: L, hi });

          selector.addEventListener("change", ()=>{
            selector.checked ? selected.add(key) : selected.delete(key);
            updateSelectionUI();
          });
          td.addEventListener("click",(e)=>{
            if (!desktopBulkMode || e.target === input || e.target === selector || e.target.closest(".hopperGeometryPopover") || e.target.closest(".desktopWeightVisualReadout input")) return;
            selector.checked = !selector.checked;
            selector.dispatchEvent(new Event("change"));
          });
          td.addEventListener("keydown", event=>{
            if (!desktopBulkMode || !["Enter", " "].includes(event.key) || event.target.closest("input")) return;
            event.preventDefault();
            selector.checked = !selector.checked;
            selector.dispatchEvent(new Event("change"));
          });
          input.addEventListener("input",(e)=>{
            const accepted = acceptNumericInput(
              e.target,
              { min: 0, label: `${hopperBadgeLabel(L.name, hi)} weight` },
              value => { L.hoppers[hi].weight = value; visualWeightInput.value = value; }
            );
            if (!accepted) return;
            validateAndCompute({ sync: true });
            saveSession();
          });
          visualWeightInput.addEventListener("input", event=>{
            const accepted = acceptNumericInput(event.target, { min:0, label:`${hopperBadgeLabel(L.name, hi)} weight` }, value=>{ L.hoppers[hi].weight = value; input.value = value; });
            if (!accepted) return;
            validateAndCompute({ sync:true }); saveSession();
          });
          visualHeightInput?.addEventListener("input", event=>{
            // Summary readout is kept live by refreshSmartHopperState
            // (called from validateAndCompute right after this), reading
            // the same canonical field this sets - not a second,
            // positionally-addressed update here.
            const accepted = acceptNumericInput(event.target, { min:0, label:`${hopperBadgeLabel(L.name, hi)} usable ${geometryMode === "volume" ? "volume" : "height"}` }, value=>{
              if (geometryMode === "volume") L.hoppers[hi].usableGallons = value;
              else L.hoppers[hi].usableHeight = value;
            });
            if (!accepted) return;
            validateAndCompute({ sync:true }); saveSession();
          });
          return td;
      }

      state.layers.forEach(L=>{
        const tr = document.createElement("tr");
        tr.appendChild(buildWeightsLayerHeader(L));
        for (let hi=0; hi<HOPPERS_PER_LAYER; hi++) tr.appendChild(buildWeightsCell(L, hi));
        tbody.appendChild(tr);
      });
      for (let hi=0; hi<HOPPERS_PER_LAYER; hi++) headerRow.appendChild(buildWeightsPositionHeader(hi));
      thead.appendChild(headerRow);
      table.appendChild(thead);
      table.appendChild(tbody);
      frame.appendChild(table);
      scroll.appendChild(frame);
      // Weight Profiles no longer lives on this page at all: both saved
      // configuration types are shared workspace_configurations, and they
      // now sit together in the Recipe Book (see renderSplitsArea, which
      // moves #setupWeightProfilesBlock into that panel). Nothing is left
      // to put in an action toolbar here.
      // Grid first, bulk-edit panel below it - matching the reworked Recipe
      // grid, where the toolbar sits under the matrix so raising it never
      // shoves the working surface. Smart Hoppers / circumference stay on
      // top as page context, the way the Recipe context strip does.
      area.appendChild(desktopControls);
      area.appendChild(scroll);
      area.appendChild(toolbar);

      const bulkInput = toolbar.querySelector("#bulkWeight");
      const bulkHeightInput = toolbar.querySelector("#bulkHeight");
      const applyButton = toolbar.querySelector("#applyBulkWeight");
      const status = toolbar.querySelector("#weightSelectionStatus");
      bulkInput.addEventListener("input", ()=>{
        bulkInput.setCustomValidity("");
        bulkInput.setAttribute("aria-invalid", "false");
        bulkInput.title = "";
      });

      function updateSelectionUI(message){
        // The toolbar is always present on the reworked grid (it carries the
        // Smart Hoppers toggle); only the per-selection controls change.
        cellRefs.forEach((ref,key)=>{
          const isSelected = selected.has(key);
          ref.selector.checked = isSelected;
          ref.td.classList.toggle("selected", isSelected);
          ref.td.setAttribute("aria-selected", String(isSelected));
          ref.td.tabIndex = desktopBulkMode ? 0 : -1;
        });
        columnSelectors.forEach((button, layerName)=>{
          const keys = Array.from({length:HOPPERS_PER_LAYER}, (_,hi)=>`${layerName}:${hi}`);
          const count = keys.filter(key=>selected.has(key)).length;
          button.classList.toggle("selected", count === keys.length);
          button.classList.toggle("partiallySelected", count > 0 && count < keys.length);
          button.setAttribute("aria-pressed", count === keys.length ? "true" : (count ? "mixed" : "false"));
        });
        rowSelectors.forEach((button, hi)=>{
          const keys = state.layers.map(L=>`${L.name}:${hi}`);
          const count = keys.filter(key=>selected.has(key)).length;
          button.classList.toggle("selected", count === keys.length);
          button.classList.toggle("partiallySelected", count > 0 && count < keys.length);
          button.setAttribute("aria-pressed", count === keys.length ? "true" : (count ? "mixed" : "false"));
        });
        const bulkInputs = [bulkInput, bulkHeightInput].filter(Boolean);
        const hasBulkValue = bulkInputs.some(field=>field.value.trim() !== "");
        const validBulkValues = bulkInputs.every(field=>!field.value.trim() || validation.validateNumber(field.value, { min:0 }).valid);
        applyButton.disabled = selected.size === 0 || !hasBulkValue || !validBulkValues;
        // Fixed "Apply": the selection count already reads out in the status
        // line beside it, and a growing "Apply to N hoppers" label kept
        // pushing the toolbar row past its width on a tablet.
        applyButton.textContent = "Apply";
        status.textContent = message || (
          selected.size === 0
            ? "No hoppers selected"
            : `${selected.size} hopper${selected.size === 1 ? "" : "s"} selected`
        );
      }

      toolbar.querySelector("#clearWeightSelection").addEventListener("click", ()=>{
        selected.clear();
        updateSelectionUI();
      });
      // Edit is the one place selection/bulk-apply lives now - there's no
      // standalone "Bulk edit" mode to toggle independently of View
      // anymore. Switching View to Edit turns on cell selection (a click
      // on a cell that isn't its input/wrench toggles selection, same as
      // the old bulk mode did) and reveals the toolbar built above;
      // switching back to Summary clears any selection and hides it.
      // Kept as the single place that means "stop editing here" now that
      // Weight Profiles has moved to the Recipe Book: the only thing it
      // still does is drop the selection, which is what every caller
      // (Android Back, page switches) actually wanted from it.
      function setDesktopProfilesOpen(open){
        desktopProfilesOpen = !!open;
        if (desktopProfilesOpen) setDesktopWeightView("summary");
      }
      exitWeightsBulkModeFn = () => setDesktopWeightView("summary");
      function setDesktopWeightView(mode){
        // The wide weights grid has no Summary any more - it is always
        // live, exactly like the reworked Recipe grid. The parameter is
        // kept so the existing exit hook (Android Back, page switches) can
        // still ask for "summary" and get the one sane thing left: the
        // selection dropped.
        if (mode !== "edit") selected.clear();
        desktopWeightView = "edit";
        weightsViewMode = desktopWeightView;
        desktopBulkMode = true;
        weightsBulkModeActive = false;
        area.dataset.desktopWeightView = desktopWeightView;
        area.dataset.desktopBulkMode = "true";
        toolbar.hidden = false;
        // Nothing left to switch between, so the control goes away with the
        // mode rather than sitting there as a no-op.
        if (desktopViewToggle) desktopViewToggle.hidden = true;
        updateSelectionUI();
      }
      desktopViewToggle.addEventListener("click", event=>{
        const button = event.target.closest("button[data-weight-view]");
        if (!button) return;
        setDesktopWeightView(desktopWeightView === "edit" ? "summary" : "edit");
      });
      [bulkInput, bulkHeightInput].filter(Boolean).forEach(field=>field.addEventListener("input", ()=>updateSelectionUI()));
      applyButton.addEventListener("click", ()=>{
        const optionalValue = (field, label)=>{
          if (!field || !field.value.trim()) return { valid:true, value:null };
          const result = validation.validateNumber(field.value, { min:0, label });
          field.setCustomValidity(result.valid ? "" : result.message);
          field.setAttribute("aria-invalid", String(!result.valid));
          field.title = result.valid ? "" : result.message;
          return result;
        };
        const result = optionalValue(bulkInput, "Bulk weight");
        const heightResult = optionalValue(bulkHeightInput, "Bulk height");
        if (!result.valid || !heightResult.valid) return;
        if (result.value === null && heightResult.value === null){ status.textContent = "Enter a weight or height to apply"; return; }

        selected.forEach(key=>{
          const ref = cellRefs.get(key);
          if (!ref) return;
          if (result.value !== null){ ref.layer.hoppers[ref.hi].weight = result.value; ref.input.value = String(result.value); ref.visualWeightInput.value = String(result.value); }
          if (heightResult.value !== null){
            if (geometryMode === "volume") ref.layer.hoppers[ref.hi].usableGallons = heightResult.value;
            else ref.layer.hoppers[ref.hi].usableHeight = heightResult.value;
            if (ref.visualHeightInput) ref.visualHeightInput.value = String(heightResult.value);
          }
        });
        validateAndCompute({ sync: true });
        saveSession();
        updateSelectionUI("Bulk values applied");
      });

      updateSelectionUI();
      // Reapply the persisted view rather than forcing Summary, so toggling
      // Smart Hoppers (which re-renders) doesn't drop the operator out of
      // Edit mid-change.
      setDesktopWeightView(weightsViewMode);

      hookToggle(
        "smartHoppersToggle",
        ()=> !!state.smartHoppersEnabled,
        (v)=>{ state.smartHoppersEnabled = !!v; renderWeightsArea(); }
      );

      placeWeightsViewToggleForPage();
      refreshSmartHopperState();
    }

    // The single source of truth for whether a hopper's weight is
    // Smart-Hoppers-computable, and what that value is. Used both for
    // display (refreshSmartHopperState below) and for the run-down formula
    // itself (effectiveHopperWeight, used from validateAndCompute) - so
    // there's exactly one place that decides "is this hopper smart" and
    // one formula, never two implementations that could drift apart.
    // Returns null (not a fallback value) when any of the three conditions
    // aren't met, so callers can't accidentally treat "not computable" as 0.
    // Requires the resin's own measured bulk_density_lb_ft3 - deliberately
    // does not estimate bulk density from polymer density and a packing
    // factor, since packing factor varies too much per resin to guess at
    // safely. A hopper without a measured bulk density on its resin simply
    // isn't computable; the operator's own entered weight is used instead.
    // Geometry mode (cylindrical vs. volume) is resolved once from the
    // connected line via currentSmartHopperGeometryMode() - never asked of
    // the operator - and gates which fields are required and which
    // calculators.js formula runs. A hopper on a line with no resolvable
    // geometry mode (geometryMode === null) is never computable.
    function smartHopperComputation(hopper){
      if (!state.smartHoppersEnabled) return null;
      const geometryMode = currentSmartHopperGeometryMode();
      if (geometryMode === "volume"){
        const gallonsVal = clampNum(hopper.usableGallons);
        if (!(gallonsVal > 0 && hopper.resinName)) return null;
        const resin = resinLookup?.findExactResin?.(hopper.resinName, resinCatalogRecords);
        const bulkDensity = resin?.bulk_density_lb_ft3;
        if (!bulkDensity) return null;
        const value = calculators.calculateHopperVolumeWeight(gallonsVal, bulkDensity);
        if (!Number.isFinite(value) || value <= 0) return null;
        return { value, resin, bulkDensity };
      }
      if (geometryMode === "cylindrical"){
        const heightVal = clampNum(hopper.usableHeight);
        const circVal = clampNum(state.hopperCircumference);
        if (!(heightVal > 0 && circVal > 0 && hopper.resinName)) return null;
        const resin = resinLookup?.findExactResin?.(hopper.resinName, resinCatalogRecords);
        const bulkDensity = resin?.bulk_density_lb_ft3;
        if (!bulkDensity) return null;
        const value = calculators.calculateHopperWeight(circVal, heightVal, bulkDensity);
        if (!Number.isFinite(value) || value <= 0) return null;
        return { value, resin, bulkDensity };
      }
      return null;
    }

    // The weight the run-down formula (and anything else that needs "how
    // much resin is actually in this hopper") should use: the Smart
    // Hoppers computed value when available, otherwise the operator's own
    // entered weight - never both, never neither silently.
    function effectiveHopperWeight(hopper){
      return smartHopperComputation(hopper)?.value ?? clampNum(hopper.weight);
    }

    // Recomputes, for every hopper, whether a Smart Hoppers weight is
    // currently computable, and updates every UI surface that reflects it
    // in place - never a re-render, so this is safe to call from
    // validateAndCompute() on every keystroke (including while a wrench
    // popover is open) without ever closing anything. That depends on
    // state.layers[].hoppers[] fields (usableHeight, circumference,
    // resinName) that can change from several places - the wrench popover
    // in Receiver Hopper Weights, and Recipe Setup's own resin input - so
    // this is called centrally from validateAndCompute rather than wired
    // individually into every one of those call sites. Surfaces updated:
    // the computed-weight readout under the weight field (Receiver Hopper
    // Weights), and the small "SMART" badge next to the tracking clock
    // (Recipe Setup).
    function refreshSmartHopperState(){
      const geometryMode = currentSmartHopperGeometryMode();
      state.layers.forEach(L=>{
        L.hoppers.forEach((hopper, hi)=>{
          const smart = smartHopperComputation(hopper);

          const mobileSummaryWeight=document.getElementById(mobileSummaryWeightId(L.name, hi));
          if(mobileSummaryWeight){
            const value=smart ? Math.round(smart.value) : clampNum(hopper.weight);
            mobileSummaryWeight.querySelector("span").textContent=String(value);
            mobileSummaryWeight.classList.toggle("smart",!!smart);
            if(smart){
              mobileSummaryWeight.setAttribute("aria-label",`${hopperBadgeLabel(L.name, hi)} Smart-calculated weight, ${value} pounds`);
              mobileSummaryWeight.title=`Smart-calculated from ${hopperBadgeLabel(L.name, hi)} geometry and ${smart.resin.resin_code} bulk density.`;
            }else{
              mobileSummaryWeight.setAttribute("aria-label",`${hopperBadgeLabel(L.name, hi)} manual weight, ${value} pounds`);
              mobileSummaryWeight.removeAttribute("title");
            }
          }

          const desktopSummaryWeight=document.getElementById(desktopSummaryWeightId(L.name, hi));
          if(desktopSummaryWeight){
            const value=smart ? Math.round(smart.value) : clampNum(hopper.weight);
            desktopSummaryWeight.querySelector("span").textContent=String(value);
            desktopSummaryWeight.classList.toggle("smart",!!smart);
            desktopSummaryWeight.setAttribute("aria-label",`${hopperBadgeLabel(L.name, hi)} ${smart ? "Smart-calculated" : "manual"} weight, ${value} pounds`);
            if(smart) desktopSummaryWeight.title=`Smart-calculated from ${hopperBadgeLabel(L.name, hi)} geometry and ${smart.resin.resin_code} bulk density.`;
            else desktopSummaryWeight.removeAttribute("title");
          }

          // Usable geometry has one canonical value per mode
          // (hopper.usableHeight or hopper.usableGallons) and no
          // Smart/manual distinction of its own - unlike weight above, it
          // is never computed, only entered. Same targeted-by-id refresh
          // as the weight spans above, so every write path (individual edit,
          // wrench popover, bulk apply) converges on this one place instead
          // of each maintaining its own positional DOM update. The element
          // simply doesn't exist when geometryMode is null.
          const geometryVal = geometryMode === "volume" ? clampNum(hopper.usableGallons) : clampNum(hopper.usableHeight);
          const mobileSummaryHeight=document.getElementById(mobileSummaryHeightId(L.name, hi));
          if(mobileSummaryHeight) mobileSummaryHeight.querySelector("span").textContent=String(geometryVal);
          const desktopSummaryHeight=document.getElementById(desktopSummaryHeightId(L.name, hi));
          if(desktopSummaryHeight) desktopSummaryHeight.querySelector("span").textContent=String(geometryVal);

          const computedEl = document.getElementById(computedWeightId(L.name, hi));
          if (computedEl){
            if (smart){
              computedEl.hidden = false;
              // Compact "✓ N lb" on both surfaces: the always-live wide grid's
              // cell is too narrow for a "Calculated:" label, and the full
              // explanation is on the hover title below.
              computedEl.textContent = `✓ ${fmtNum(smart.value, 1)} lb`;
              computedEl.title = `Computed from ${hopperBadgeLabel(L.name, hi)}'s geometry and ${smart.resin.resin_code}'s bulk density (${smart.bulkDensity} lb/ft³). Used for the run-down formula instead of the entered weight above.`;
            } else {
              computedEl.hidden = true;
              computedEl.textContent = "";
              computedEl.removeAttribute("title");
            }
          }

          const badgeEl = document.getElementById(smartBadgeId(L.name, hi));
          if (badgeEl) badgeEl.hidden = !smart;
          const hopperNameEl = document.getElementById(hopperNameId(L.name, hi));
          if (hopperNameEl) hopperNameEl.classList.toggle("smart", !!smart);
        });
      });
    }

    // Asks which recipe(s) to put on the sheet before printRecipeSheet does
    // any DOM work, so the pure render/print action never has to know about
    // confirmation UI. "Next" and "Both" are disabled when nothing is
    // planned - there is nothing meaningful to carry to the line.
    function openPrintRecipeDialog(){
      const dialog = $("printRecipeDialog");
      if (!dialog?.showModal) return;
      const planned = hasPlannedRecipe();
      const nextButton = $("printRecipeNextButton");
      const bothButton = $("printRecipeBothButton");
      if (nextButton) nextButton.disabled = !planned;
      if (bothButton) bothButton.disabled = !planned;
      dialog.addEventListener("close", ()=>{
        const value = dialog.returnValue;
        if (value === "current" || value === "next" || value === "both") printRecipeSheet(value);
      }, { once:true });
      dialog.showModal();
    }

    // The layers a print section reads, independent of which page (Current
    // or Next) happens to be open in the editor right now - a printed sheet
    // must reflect the page the operator asked for, not whichever one they
    // were last looking at. "current" reads the live recipe directly;
    // "next" reads the durable plan (never the working copy - printing must
    // not depend on Next having been opened this session) and reshapes it
    // from its stored resin_name/layer_pct fields to the resinName/layerPct
    // shape the sheet builder shares with the live recipe.
    function recipeSheetLayersFor(page){
      if (page === "next"){
        const plan = window.PolynNextRecipe?.normalize(state.nextRecipe);
        return (plan?.layers || []).map(layer=>({
          name: layer.name,
          layerPct: layer.layer_pct,
          hoppers: (layer.hoppers || []).map(hopper=>({ resinName: hopper.resin_name, pct: hopper.pct }))
        }));
      }
      return state.layers;
    }

    // One recipe's worth of the sheet: a header naming the page/workspace/
    // line, then a single overview table - to read like the printouts
    // operators already get off the dosing controller itself (material
    // overview: resin code and value stacked in each cell). Orientation
    // follows the on-screen Recipe matrix setting (state.recipeLayerOrientation)
    // so the printed axis always matches what the operator was just looking
    // at: layers as rows when "left" (the controller's own layout), hoppers
    // as rows when "top".
    function buildRecipePrintSection(page){
      const layers = recipeSheetLayersFor(page);
      const section = document.createElement("div");
      section.className = "printSheetSection";

      const header = document.createElement("div");
      header.className = "printSheetHeader";
      const title = document.createElement("h1");
      // Names the page it came from, so a sheet carried to the line is never
      // mistaken for the recipe that is actually running.
      title.textContent = page === "next" ? "Next Recipe" : "Current Recipe";
      const meta = document.createElement("div");
      meta.className = "printSheetMeta";
      const workspaceName = lineSync?.getState?.().selectedWorkspace?.name || "Local";
      const lineTypeLabel = `${state.lineType} layer${state.lineType === 1 ? "" : "s"}`;
      const namingLabel = derivedHopperNamingMode() === "main" ? "Main + 1–5" : "1–6";
      meta.textContent = `${workspaceName} · ${lineTypeLabel} · Hopper naming: ${namingLabel} · Printed ${new Date().toLocaleString()}`;
      header.append(title, meta);
      section.append(header);

      // Column headers are naming-mode-generic (not per-layer, unlike
      // hopperBadgeLabel) since H1's label is otherwise identical across
      // every layer in "standard" mode and the layer identity is carried by
      // the row/column it lands in instead.
      const hopperColumnLabels = derivedHopperNamingMode() === "main"
        ? ["Main", "1", "2", "3", "4", "5"]
        : ["H1", "H2", "H3", "H4", "H5", "H6"];

      const hopperCell = h=>{
        const cell = document.createElement("td");
        const resinName = normName(h?.resinName);
        const nameLine = document.createElement("div");
        nameLine.className = "printSheetResin";
        nameLine.textContent = resinName || "NOT USED";
        const pctLine = document.createElement("div");
        pctLine.className = "printSheetPct";
        pctLine.textContent = `${fmtNum(clampNum(h?.pct), 2)}%`;
        cell.append(nameLine, pctLine);
        return cell;
      };

      // The overall layer percentage rides next to the layer letter itself
      // (in whichever axis carries the layer - row header when layers are
      // left, column header when layers are on top) instead of getting a
      // whole extra row/column of its own.
      const layerLabelCell = (name, layerPct, scope="row")=>{
        const cell = document.createElement("th");
        cell.className = "printSheetLayerLabel";
        cell.scope = scope;
        const nameSpan = document.createElement("span");
        nameSpan.textContent = name;
        const pctSpan = document.createElement("span");
        pctSpan.className = "printSheetLayerPct";
        pctSpan.textContent = `${fmtNum(clampNum(layerPct), 2)}%`;
        cell.append(nameSpan, pctSpan);
        return cell;
      };

      const table = document.createElement("table");
      table.className = "printSheetTable";
      const thead = document.createElement("thead");
      const tbody = document.createElement("tbody");
      const layersLeft = state.recipeLayerOrientation !== "top";

      if (layersLeft){
        const headRow = document.createElement("tr");
        headRow.appendChild(document.createElement("th"));
        hopperColumnLabels.forEach(text=>{
          const th = document.createElement("th");
          th.textContent = text;
          headRow.appendChild(th);
        });
        thead.appendChild(headRow);

        layers.forEach(L=>{
          const row = document.createElement("tr");
          row.appendChild(layerLabelCell(L.name, L.layerPct));
          L.hoppers.forEach(h=> row.appendChild(hopperCell(h)));
          tbody.appendChild(row);
        });
      } else {
        // Transposed: hoppers as rows, layers as columns.
        const headRow = document.createElement("tr");
        headRow.appendChild(document.createElement("th"));
        layers.forEach(L=> headRow.appendChild(layerLabelCell(L.name, L.layerPct, "col")));
        thead.appendChild(headRow);

        hopperColumnLabels.forEach((label, hi)=>{
          const row = document.createElement("tr");
          const hopperLabel = document.createElement("th");
          hopperLabel.className = "printSheetLayerLabel";
          hopperLabel.scope = "row";
          hopperLabel.textContent = label;
          row.appendChild(hopperLabel);
          layers.forEach(L=> row.appendChild(hopperCell(L.hoppers[hi])));
          tbody.appendChild(row);
        });
      }

      table.append(thead, tbody);
      section.append(table);
      return section;
    }

    function printRecipeSheet(which){
      const existing = document.getElementById("recipePrintSheet");
      if (existing) existing.remove();

      const sheet = document.createElement("div");
      sheet.id = "recipePrintSheet";

      const pages = which === "both" ? ["current", "next"] : [which === "next" ? "next" : "current"];
      pages.forEach((page, index)=>{
        const section = buildRecipePrintSection(page);
        // Both recipes share one page rather than each starting a fresh
        // sheet of paper - a divider between them is enough to tell them
        // apart.
        if (index > 0) section.classList.add("printSheetSectionDivider");
        sheet.append(section);
      });

      document.body.appendChild(sheet);
      window.print();
    }

    /* ============================
     * Recipe pages: Current and Next
     * ============================
     * Two pages of one Recipe workspace. Current is state.layers, the
     * operational recipe that drives the Timeline. Next is a plan for the
     * upcoming changeover, held durably as a recipe payload in
     * state.nextRecipe (see next-recipe.js) and edited through a working
     * layers-shaped array, because Bulk Edit and Rearrange mutate layer
     * objects in place and need the same shape the grid already renders.
     *
     * The grid, Bulk Edit and Rearrange all iterate recipeLayers() instead of
     * state.layers, and their handlers close over the layer/hopper objects
     * they were given - so they operate on whichever page is showing without
     * any of them knowing that two pages exist. Everything operational
     * (Timeline, readiness, run-down, production) keeps reading state.layers
     * directly and is unaffected by the selected page. */

    let activeRecipePage = "current";           // "current" | "next" | "weights" | "saved"; not persisted - Recipe always opens on Current
    let nextRecipeWorking = null;               // layers-shaped working copy of state.nextRecipe

    function isSavedRecipesPage(){ return activeRecipePage === "saved"; }
    function isNextRecipePage(){ return activeRecipePage === "next"; }
    function isWeightsPage(){ return activeRecipePage === "weights"; }

    // The plan follows the line's own layer structure rather than carrying a
    // structure of its own: layer count is a property of the line, and a plan
    // whose shape disagreed with the line could never be promoted cleanly.
    function ensureNextRecipeWorking(){
      const names = getLayerNamesForType(state.lineType);
      const stored = window.PolynNextRecipe?.normalize(state.nextRecipe) || null;
      const byName = new Map((stored?.layers || []).map(layer=>[layer.name, layer]));
      const previous = new Map((nextRecipeWorking || []).map(layer=>[layer.name, layer]));

      nextRecipeWorking = names.map(name=>{
        const source = previous.get(name) || null;
        const savedLayer = byName.get(name);
        const hoppers = Array.from({length:HOPPERS_PER_LAYER}, (_, index)=>{
          if (source) return source.hoppers[index];
          const savedHopper = savedLayer?.hoppers?.[index];
          return {
            pct: clampNum(savedHopper?.pct),
            resinName: normName(savedHopper?.resin_name || ""),
            // A plan holds no operational or physical state. These exist only
            // because the grid and the rearrangement module expect the shape;
            // they are never read for the plan and never written back.
            weight: 0, track: false, pumpOff: false, usableHeight: 0, circumference: 0, usableGallons: 0
          };
        });
        return source || { name, layerPct: clampNum(savedLayer?.layer_pct), hoppers };
      });
      // H1 is derived, exactly as ensureLayers() does for the live recipe. A
      // layer the operator never touched would otherwise sit at 0 instead of
      // the automatic remainder, and the plan could never satisfy the H1
      // parity rule that gates promotion.
      nextRecipeWorking.forEach(recomputeAutoH1);
      return nextRecipeWorking;
    }

    // Serializes the working plan back to the durable payload. Called from
    // snapshotPayload so every existing saveSession() in the edit handlers
    // persists the plan without any of them being changed.
    function commitNextRecipeWorking(){
      if (!nextRecipeWorking) return;
      const payload = window.PolynNextRecipe?.fromCurrent({
        lineType: state.lineType,
        hopperNamingLine9: state.hopperNamingLine9,
        layers: nextRecipeWorking
      });
      state.nextRecipe = window.PolynNextRecipe?.normalize(payload) || null;
      // The plan is committed on every save, which is also the moment the
      // "a recipe is planned" marker can start or stop being true.
      syncPlannedRecipeIndicator();
    }

    function hasPlannedRecipe(){
      return !!window.PolynNextRecipe?.isMeaningful(state.nextRecipe);
    }

    function syncPlannedRecipeIndicator(){
      const dot = $("recipePageTabNextDot");
      if (!dot) return;
      const planned = hasPlannedRecipe();
      dot.hidden = !planned;
      $("recipePageTabNext")?.setAttribute("aria-label", planned ? "Next — a recipe is planned" : "Next");
    }

    /** The layers the Recipe editor should read and write right now. */
    function recipeLayers(){
      return isNextRecipePage() ? ensureNextRecipeWorking() : state.layers;
    }
    // The OTHER page's recipe, read-only, for the cross-resin overlay: the
    // live recipe while planning Next, and the durable plan while editing
    // Current (state.nextRecipe, never the working copy - a page switch has
    // already committed it). The one deliberate cross-page read in the
    // editor; everything else must keep going through recipeLayers() so the
    // two pages never share an array. Hopper resin lives under `resinName` on
    // the live recipe and `resin_name` on a normalized plan payload.
    function otherRecipeResinAt(layerIndex, hopperIndex){
      const layers = isNextRecipePage()
        ? state.layers
        : (window.PolynNextRecipe?.normalize(state.nextRecipe)?.layers || []);
      const hopper = layers?.[layerIndex]?.hoppers?.[hopperIndex];
      return normName((hopper && (hopper.resinName ?? hopper.resin_name)) || "");
    }

    // Recipe edits are deliberately reversible within the open session. Keep
    // Current and Next separate: they are two different working documents,
    // and moving between their tabs must never make an Undo alter the other.
    const RECIPE_HISTORY_LIMIT = 40;
    const recipeEditHistory = { current:{undo:[],redo:[]}, next:{undo:[],redo:[]} };
    let recipeEditInputSnapshot = null;
    let recipeRearrangementHistoryBefore = null;

    function cloneRecipeLayers(layers){
      return (layers || []).map(layer=>({
        name:layer.name,
        layerPct:clampNum(layer.layerPct),
        hoppers:(layer.hoppers || []).map(hopper=>({
          pct:clampNum(hopper.pct),
          weight:clampNum(hopper.weight),
          resinName:normName(hopper.resinName || ""),
          track:!!hopper.track,
          pumpOff:!!hopper.pumpOff,
          ...(hopper.pumpOff && Number(hopper.pumpOffAt) > 0 ? { pumpOffAt: Number(hopper.pumpOffAt) } : {}),
          usableHeight:clampNum(hopper.usableHeight),
          circumference:clampNum(hopper.circumference),
          usableGallons:clampNum(hopper.usableGallons)
        }))
      }));
    }
    function recipeEditHistoryKey(){ return isNextRecipePage() ? "next" : "current"; }
    /* Which recipe a history operation addresses. The grid's own handlers
     * pass nothing (or, from a click listener, an Event) and get the page
     * the grid is showing - exactly as before. A caller that names a page
     * gets that page whatever the grid happens to be showing: the Station
     * console addresses Current and Next explicitly and must not depend on
     * a hidden tab. Anything that is not a page name is "not named". */
    function recipeHistoryPage(page){
      return page === "next" || page === "current" ? page : recipeEditHistoryKey();
    }
    /* The layers array a page's history reads and writes: the live recipe,
     * or the working plan (created on first use, as visiting Next does). */
    function recipeLayersForPage(page){
      return page === "next" ? ensureNextRecipeWorking() : state.layers;
    }
    // Whether each document has anything to undo or redo, for the Station
    // bridge: the two facts its buttons need, never the entries themselves.
    function recipeHistoryAvailability(){
      const of = page=>({
        canUndo: recipeEditHistory[page].undo.length > 0,
        canRedo: recipeEditHistory[page].redo.length > 0
      });
      return { current: of("current"), next: of("next") };
    }
    function snapshotRecipeEdit(page){
      const key = recipeHistoryPage(page);
      const next = key === "next";
      return {
        layers:cloneRecipeLayers(recipeLayersForPage(key)),
        lots:{...(next ? state.nextRecipeLots : state.resinLots || {})}
      };
    }
    function recordRecipeEdit(before, page){
      const key = recipeHistoryPage(page);
      if (!before || JSON.stringify(before) === JSON.stringify(snapshotRecipeEdit(key))) return;
      const history = recipeEditHistory[key];
      history.undo.push(before);
      if (history.undo.length > RECIPE_HISTORY_LIMIT) history.undo.shift();
      history.redo.length = 0;
      syncRecipeEditHistoryControls();
    }
    function beginRecipeEditInput(){
      if (!recipeEditInputSnapshot) recipeEditInputSnapshot={page:recipeEditHistoryKey(),state:snapshotRecipeEdit()};
    }
    function finishRecipeEditInput(){
      const pending=recipeEditInputSnapshot;
      recipeEditInputSnapshot=null;
      if (pending?.page === recipeEditHistoryKey()) recordRecipeEdit(pending.state);
    }
    function applyRecipeEditSnapshot(snapshot, page){
      if (!snapshot) return;
      if (recipeHistoryPage(page) === "next"){
        nextRecipeWorking=cloneRecipeLayers(snapshot.layers);
        state.nextRecipeLots={...(snapshot.lots || {})};
      }else{
        state.layers=cloneRecipeLayers(snapshot.layers);
        state.resinLots={...(snapshot.lots || {})};
      }
      recipeEditInputSnapshot=null;
      renderSplitsArea();
      validateAndCompute({sync:true,immediate:true,kind:"edit"});
      // Whether the save landed, for a caller that reports it (the Station
      // executor); the grid's own callers ignore it, as they always have.
      return saveSession();
    }
    function undoRecipeEdit(page){
      const key=recipeHistoryPage(page);
      const history=recipeEditHistory[key];
      const previous=history.undo.pop();
      if (!previous) return;
      history.redo.push(snapshotRecipeEdit(key));
      return applyRecipeEditSnapshot(previous, key);
    }
    function redoRecipeEdit(page){
      const key=recipeHistoryPage(page);
      const history=recipeEditHistory[key];
      const next=history.redo.pop();
      if (!next) return;
      history.undo.push(snapshotRecipeEdit(key));
      return applyRecipeEditSnapshot(next, key);
    }
    function syncRecipeEditHistoryControls(){
      const history=recipeEditHistory[recipeEditHistoryKey()];
      document.querySelectorAll("#recipeUndo").forEach(button=>{ button.disabled=history.undo.length===0; });
      document.querySelectorAll("#recipeRedo").forEach(button=>{ button.disabled=history.redo.length===0; });
    }
    // A scan/load replaces a whole document rather than editing the one the
    // operator was working in. Do not leave snapshots from the displaced
    // recipe available to undo into it. Reset Recipe is intentionally
    // different: it records its before-state so the confirmed destructive
    // edit can still be undone during this session.
    function discardRecipeEditHistory(page=recipeEditHistoryKey()){
      const history=recipeEditHistory[page];
      if (!history) return;
      history.undo.length=0;
      history.redo.length=0;
      if (recipeEditInputSnapshot?.page===page) recipeEditInputSnapshot=null;
      if (page===recipeEditHistoryKey()) syncRecipeEditHistoryControls();
    }

    /* The plan's own percentage totals, for the notification bell only (see
     * readNextRecipeFacts). The same two rules the current recipe is measured
     * by, applied to the plan - not a second set of validation rules.
     *
     * Reads the working copy when the operator has one open so the bell keeps
     * up with live editing, and the durable payload otherwise (a plan restored
     * from a session or arriving over RT Sync is reported without the Next
     * page ever having been visited). */
    readNextRecipeFacts = function(){
      const layers = nextRecipeWorking
        || (window.PolynNextRecipe?.normalize(state.nextRecipe)?.layers || []).map(layer=>({
          name: layer.name,
          layerPct: layer.layer_pct,
          hoppers: layer.hoppers.map(hopper=>({ pct: hopper.pct, resinName: hopper.resin_name || "" }))
        }));
      const payload = layers.length
        ? window.PolynNextRecipe?.fromCurrent({
          lineType: state.lineType,
          hopperNamingLine9: state.hopperNamingLine9,
          layers
        })
        : null;
      if (!window.PolynNextRecipe?.isMeaningful(payload)){
        return { planned: false, layerTotalPct: 100, layerTotalValid: true, invalidLayers: [] };
      }
      const layerTotal = sum(layers.map(L=>clampNum(L.layerPct)));
      return {
        planned: true,
        layerTotalPct: layerTotal,
        layerTotalValid: Math.abs(layerTotal - 100) <= 0.0001,
        invalidLayers: layers
          .map(L=>({ name: L.name, totalPct: sum(L.hoppers.map(h=>clampNum(h.pct))) }))
          .filter(L=>Math.abs(L.totalPct - 100) > 0.0001)
      };
    };

    /* ---- Load Next Recipe -------------------------------------------------
     * Promotion is applyRecipePayload - the identical call Saved Recipes
     * makes - so the plan becomes the live recipe under semantics that already
     * exist and are already tested: layer percentages, resin assignments and
     * hopper percentages are replaced; receiver weights, tracking, pump-off
     * and Smart Hopper dimensions carry forward from the hopper already in
     * that position; H1 is recalculated. Nothing else on the line is touched.
     *
     * The plan is deliberately kept afterward. The operator may want to check
     * what was applied against the printed sheet, and silently destroying
     * carefully prepared data on success would be the wrong default. */

    function renderLoadNextRecipeSummary(host, summary){
      host.replaceChildren();
      if (!summary) return;
      if (summary.unchanged){
        const same = document.createElement("p");
        same.className = "muted";
        same.textContent = "The planned recipe matches the current one — loading it changes nothing.";
        host.append(same);
        return;
      }
      summary.layerChanges.forEach(change=>{
        const row = document.createElement("div");
        row.className = "loadNextSummaryRow";
        const name = document.createElement("strong");
        name.textContent = `Layer ${change.name}`;
        const value = document.createElement("span");
        value.textContent = change.from === null || change.from === undefined
          ? `${fmtNum(change.to, 2)}%`
          : `${fmtNum(change.from, 2)}% → ${fmtNum(change.to, 2)}%`;
        row.append(name, value);
        host.append(row);
      });
      const counts = [];
      if (summary.resinChanges) counts.push(`${summary.resinChanges} resin change${summary.resinChanges === 1 ? "" : "s"}`);
      if (summary.percentageChanges) counts.push(`${summary.percentageChanges} percentage change${summary.percentageChanges === 1 ? "" : "s"}`);
      if (counts.length){
        const totals = document.createElement("p");
        totals.className = "muted tiny";
        totals.textContent = counts.join(" · ");
        host.append(totals);
      }
    }

    function openLoadNextRecipeDialog(){
      const dialog = $("loadNextRecipeDialog");
      if (!dialog?.showModal) return;
      if (!window.PolynNextRecipe?.isPromotable(state.nextRecipe)) return;
      const summary = window.PolynNextRecipe.summarizeChange(
        window.PolynNextRecipe.fromCurrent(state),
        state.nextRecipe
      );
      renderLoadNextRecipeSummary($("loadNextRecipeSummary"), summary);
      dialog.addEventListener("close",()=>{
        if (dialog.returnValue === "load") loadNextRecipeIntoCurrent();
      }, { once:true });
      dialog.showModal();
    }

    function loadNextRecipeIntoCurrent(){
      const plan = window.PolynNextRecipe?.normalize(state.nextRecipe);
      if (!plan) return { ok:false };
      const result = window.PolynWorkspaceConfigurationPayloads?.applyRecipePayload(state, plan);
      if (!result?.ok) return { ok:false, message: result?.errors?.[0] };
      // Scanned lots travel with the plan they belong to, same as the recipe
      // fields themselves. state.nextRecipeLots is untouched by this (nothing
      // here reads or clears it), so it stays right alongside the Next plan
      // that produced it - only Current's copy is replaced.
      state.resinLots = { ...(state.nextRecipeLots || {}) };
      // state.nextRecipe is untouched by applyRecipePayload - the plan stays.
      discardRecipeEditHistory("current");
      syncLineTypeUI();
      renderWeightsArea(); renderSplitsArea(); validateAndCompute(); saveSession();
      notifyActiveJobMutation({ immediate:true, kind:"load-next-recipe" });
      return { ok:true };
    }

    /* ---- Load Current Recipe ----------------------------------------------
     * The mirror of Load Next Recipe, and how most changeovers actually get
     * planned: the next run is usually the current one with two or three
     * hoppers different, so starting from a blank grid means retyping a
     * recipe that is already on screen.
     *
     * Only a recipe payload crosses over. createRecipePayload structurally
     * cannot carry receiver weights, tracking, pump-off or Smart Hopper
     * dimensions (see next-recipe.js), so copying Current into Next cannot
     * smuggle operational state into the plan - and nothing here writes to
     * state.layers, so the running recipe is not touched at all. */

    function openLoadCurrentRecipeDialog(){
      const dialog = $("loadCurrentRecipeDialog");
      if (!dialog?.showModal) return;
      const current = window.PolynNextRecipe?.fromCurrent(state);
      if (!window.PolynNextRecipe?.isMeaningful(current)) return;
      // Summarized in the direction the copy runs: from whatever is planned
      // now, to the current recipe about to replace it. Same renderer as Load
      // Next Recipe - it describes a before/after pair, not a fixed page.
      const summary = window.PolynNextRecipe.summarizeChange(state.nextRecipe, current);
      renderLoadNextRecipeSummary($("loadCurrentRecipeSummary"), summary);
      dialog.addEventListener("close",()=>{
        if (dialog.returnValue === "load") loadCurrentRecipeIntoNext();
      }, { once:true });
      dialog.showModal();
    }

    function loadCurrentRecipeIntoNext(){
      const plan = window.PolynNextRecipe?.normalize(window.PolynNextRecipe?.fromCurrent(state));
      if (!plan) return { ok:false };
      state.nextRecipe = plan;
      // Drop the working copy so the grid rebuilds from the payload just
      // written: ensureNextRecipeWorking() prefers an existing working copy
      // over stored state, and would otherwise keep showing the old plan.
      nextRecipeWorking = null;
      // Scanned lots follow the resins they belong to, mirroring the way
      // promotion carries state.nextRecipeLots across into state.resinLots.
      state.nextRecipeLots = { ...(state.resinLots || {}) };
      discardRecipeEditHistory("next");
      renderSplitsArea();
      // The operational recipe did not change; this only refreshes the bell's
      // view of the plan (attentionFacts.nextRecipe).
      validateAndCompute();
      saveSession();
      notifyActiveJobMutation({ immediate:true, kind:"load-current-recipe" });
      return { ok:true };
    }

    function syncRecipePageUI(){
      document.body.dataset.recipePage = activeRecipePage;
      const savedTab = $("recipePageTabSaved");
      // Recipe Book is a real tab everywhere now - phones and tablets swap
      // the matrix for the panel in place, same as desktop.
      if (savedTab) savedTab.hidden = false;
      document.querySelectorAll(".recipePageTab").forEach(tab=>{
        const selected = tab.dataset.recipePage === activeRecipePage;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
        // Roving tabindex: the strip is one stop, arrows move within it.
        tab.tabIndex = selected ? 0 : -1;
      });
      const panel = $("splitsArea");
      const labelledBy = isSavedRecipesPage()
        ? "recipePageTabSaved"
        : isWeightsPage()
          ? "recipePageTabWeights"
          : (isNextRecipePage() ? "recipePageTabNext" : "recipePageTabCurrent");
      if (panel) panel.setAttribute("aria-labelledby", labelledBy);
      const viewToggle = $("recipeViewToggle");
      // Summary/Edit has nothing left to switch between above the compact
      // mobile breakpoint - the reworked grid is always live (see
      // reworkedGrid in renderSplitsArea). This function is the single
      // owner of the control's visibility, so the condition belongs here
      // rather than being set from a renderer that runs before it.
      if (viewToggle) viewToggle.hidden = isSavedRecipesPage() || isWeightsPage() || !layoutModeQueries.compactRecipe.matches;
      const headerControls = $("recipeHeaderControls");
      if (headerControls) headerControls.hidden = isSavedRecipesPage();
      const headerActions = $("recipeHeaderActions");
      // Current/Next fill this with Promote/Load Current/Print; the reworked
      // Weights grid fills it with Smart Hoppers + the shared circumference
      // (see renderWeightsArea). Only the Recipe Book has nothing for it.
      if (headerActions) headerActions.hidden = isSavedRecipesPage();
      syncPlannedRecipeIndicator();
    }

    function setRecipePage(page){
      const next = page === "next" ? "next" : page === "weights" ? "weights" : page === "saved" ? "saved" : "current";
      if (next === activeRecipePage) return;
      // Leaving Next: fold the working plan back into durable state before the
      // grid stops pointing at it.
      if (activeRecipePage === "next") commitNextRecipeWorking();
      if (next === "saved" || next === "weights"){
        splitsBulkModeActive = false;
        if (hopperRearrangement?.active){
          window.PolynHopperRearrangement.apply(recipeLayers(), hopperRearrangement.baseline);
          hopperRearrangement = null;
        }
      }
      activeRecipePage = next;
      // Layer A on Current and Layer A on Next are different recipes, so an
      // armed copy must not survive the switch and silently paste the wrong
      // one.
      recipeLayerCopySource = null;
      // On desktop this opens the page-replacement panel. On Current/Next it
      // guarantees the old below-grid disclosure cannot reappear.
      splitsSavedRecipesOpen = next === "saved";
      syncRecipePageUI();
      renderSplitsArea();
      // Readiness and the Timeline always describe the operational recipe, so
      // this deliberately does not re-run validation against the plan.
      saveSession();
    }

    // Route the operator from a Timeline missing-weight row to the existing
    // Receiver Hopper Weights editor, with that hopper's field targeted. This
    // is a navigation helper, not a new weight-entry surface: it reuses the
    // same panel + page moves the attention centre's "open-weights" action
    // uses (setWorkspacePanel + setRecipePage), the shared weightsViewMode
    // state renderWeightsArea() reads on every render, and the existing
    // #w_<layer>_<index> weight input the desktop matrix already renders.
    // layerName is the layer's name (flat rows carry layer:L.name); hi is the
    // physical hopper index.
    function openHopperWeightEditor(layerName, hi){
      if (!isDesktopLayout() && state.mobileTimelineOnly){
        // The correction lives in a panel the timeline-only view hides.
        applyMobileTimelineMode(false);
        saveSession();
      }
      // The weight fields only render in the matrix's Edit view, so ask for it
      // before the page renders - renderWeightsArea() picks this up itself.
      weightsViewMode = "edit";
      const alreadyOnWeights = activeRecipePage === "weights";
      setWorkspacePanel("splitsBlock", { reveal: true });
      setRecipePage("weights");
      // setRecipePage() no-ops when the page is already active; make sure the
      // matrix still re-renders into Edit view in that case.
      if (alreadyOnWeights) renderWeightsArea();

      const panel = $("splitsBlock");
      if (!isDesktopLayout() && panel){
        // Same reassertion openRecipeFromAttention() does: a closing footer
        // dialog can defer the <details> toggle in a native WebView.
        document.body.dataset.mobileWorkspace = "panel";
        panel.classList.add("mobile-active");
        panel.open = true;
      }

      const usable = el => !!el && !el.disabled && el.getClientRects().length > 0;
      const label = hopperBadgeLabel(layerName, hi);
      // Land on this hopper's weight field. The desktop Edit matrix shows it
      // as the labelled ".desktopVisualWeight" input; the compact
      // #w_<layer>_<index> input is the fallback. On touch the matrix inputs
      // are deliberately non-focusable, so it falls back to the Edit toggle
      // or the first field - the nearest existing weight-edit control.
      const pickTarget = ()=>{
        const host = $("weightsArea");
        if (!host) return null;
        return [
          host.querySelector(`input[aria-label="${label} manual weight in pounds"]`),
          document.getElementById(weightId(layerName, hi)),
          host.querySelector('[data-weight-view="edit"]:not(.active)'),
          host.querySelector('[data-weight-view="edit"]'),
          host.querySelector('input:not([type=checkbox]):not([type=radio])')
        ].find(usable) || null;
      };
      // The panel reveal + matrix render + layout can take a few frames before
      // the field is measurable, so retry briefly rather than firing once.
      let tries = 0;
      const settle = ()=>{
        const target = pickTarget();
        if (!target){
          if (tries++ < 20){ setTimeout(settle, 40); }
          return;
        }
        const scrollAnchor = target.closest("td, .mobileWeightCell, tr") || target;
        try { scrollAnchor.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (error) { /* older WebView */ }
        try { target.focus(); } catch (error) { /* control went away */ }
        if (target.matches("input") && typeof target.select === "function") target.select();
      };
      // setTimeout rather than only rAF: a backgrounded/inactive tab throttles
      // rAF hard, and this is a deliberate operator action that must still land.
      setTimeout(settle, 0);
    }

    function hookRecipePageTabs(){
      const tabs = [...document.querySelectorAll(".recipePageTab")];
      if (!tabs.length) return;
      tabs.forEach((tab, index)=>{
        tab.addEventListener("click",()=>setRecipePage(tab.dataset.recipePage));
        tab.addEventListener("keydown",event=>{
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          const availableTabs = tabs.filter(candidate=>!candidate.hidden);
          const visibleIndex = availableTabs.indexOf(tab);
          const target = availableTabs[(visibleIndex + step + availableTabs.length) % availableTabs.length];
          setRecipePage(target.dataset.recipePage);
          target.focus();
        });
      });
      syncRecipePageUI();
    }

    // Summary <-> Edit. Leaving Edit abandons any in-progress rearrangement
    // rather than stranding it behind a view the operator can no longer see
    // its controls in - the same reasoning the existing panel switches use
    // when they clear each other. Cancelled (not committed): a half-finished
    // rearrangement is not an intention.
    function setRecipeViewMode(mode){
      const next = mode === "edit" ? "edit" : "summary";
      if (next === splitsViewMode) return;
      splitsViewMode = next;
      if (next === "summary"){
        splitsBulkModeActive = false;
        if (hopperRearrangement?.active){
          window.PolynHopperRearrangement.apply(recipeLayers(), hopperRearrangement.baseline);
          hopperRearrangement = null;
        }
      }
      syncRecipeViewUI();
      renderSplitsArea();
      validateAndCompute();
      saveSession();
    }

    function syncRecipeViewUI(){
      document.querySelectorAll("#recipeViewToggle [data-recipe-view]").forEach(button=>{
        const active = button.dataset.recipeView === splitsViewMode;
        button.classList.toggle("active", active);
        button.classList.toggle("primary", active);
        button.classList.toggle("actionRail", active);
        button.classList.toggle("secondary", !active);
        button.setAttribute("aria-pressed", String(active));
      });
      // Recipe's Summary button is CSS-hidden on every device now (not just
      // touch, see #recipeViewToggle in styles.css), so the one remaining
      // button always carries the Edit/Done label regardless of layout.
      const touchToggle = $("recipeViewToggle")?.querySelector('[data-recipe-view="edit"]');
      if (touchToggle){
        touchToggle.textContent = splitsViewMode === "edit" ? "Done" : "Edit";
        touchToggle.setAttribute("aria-label", splitsViewMode === "edit" ? "Done editing recipe" : "Edit recipe");
      }
    }

    function hookRecipeViewToggle(){
      const toggle = $("recipeViewToggle");
      if (!toggle) return;
      // Summary is never clickable (hidden everywhere) - the visible button
      // just flips edit/summary, on desktop the same as touch.
      toggle.addEventListener("click", event=>{
        const button = event.target.closest("button[data-recipe-view]");
        if (!button) return;
        setRecipeViewMode(splitsViewMode === "edit" ? "summary" : "edit");
      });
      syncRecipeViewUI();
    }

    // The mobile icon guide is a <details> nested inside #splitsBlock's own
    // <summary>. A click on its summary would otherwise bubble to the panel
    // <summary> and toggle the whole Recipe panel shut, so stop it here. The
    // guide's own open/close (native <details>) and outside-click / Escape
    // dismissal (module-scope handlers above) are unaffected.
    function hookRecipeInfoLegend(){
      const legend = $("recipeInfoLegend");
      legend?.querySelector(":scope > summary")?.addEventListener("click", event=>{
        event.stopPropagation();
      });
    }

    // Timeline panel's starter guide - same nested-<details> pattern as the
    // Recipe icon guide: stop its summary click from bubbling to the panel
    // <summary>, so opening the guide never collapses/expands the panel.
    function hookTimelineInfoGuide(){
      const guide = $("timelineInfoGuide");
      guide?.querySelector(":scope > summary")?.addEventListener("click", event=>{
        event.stopPropagation();
      });
    }

    // RT Sync's mobile operator reference follows the same nested-details
    // behavior as the Timeline guide, preventing the enclosing RT Sync
    // summary from toggling when its info icon is tapped.
    function hookLineSyncInfoGuide(){
      const guide = $("lineSyncInfoGuide");
      guide?.querySelector(":scope > summary")?.addEventListener("click", event=>{
        event.stopPropagation();
      });
    }

    function renderSplitsArea(){
      const area = $("splitsArea");
      if (!area) return;
      // Weight renderers own the behavior of their Summary/Edit control, but
      // Recipe owns where page-level view controls are presented. When
      // leaving the Weights page, drop the stale control now - renderWeightsArea()
      // itself (via placeWeightsViewToggleForPage()) puts a freshly wired one
      // back in this same slot whenever the Weights page is the active one.
      if (!isWeightsPage()) $("recipeHeaderControls")?.querySelector(".weightsHeaderViewToggle")?.remove();
      // Hopper Weights is a page of this workspace, but it remains the same
      // live editor used by Line Setup. Move that one real node instead of
      // cloning the UI so calculations, profiles, input IDs and event
      // handlers continue to have a single owner. Before another page clears
      // this panel, restore both movable nodes to their stable setup homes.
      const weightsArea = $("weightsArea");
      const weightsBlock = $("weightsBlock");
      const profilesBlock = $("setupWeightProfilesBlock");
      // The Recipe Book parks the shared Weight Profiles block inside
      // #splitsArea, and the area.innerHTML clear below would destroy the
      // one real element every profile action is wired to. Return it to its
      // stable Setup home first, on every page: the Book re-appends it
      // further down when it rebuilds its panel.
      if (profilesBlock && area.contains(profilesBlock)) weightsBlock?.after(profilesBlock);
      if (!isWeightsPage()){
        if (profilesBlock?.parentElement === weightsArea) weightsBlock?.after(profilesBlock);
        if (weightsArea && weightsBlock && weightsArea.parentElement !== weightsBlock.querySelector(":scope > .blockBody")){
          weightsBlock.querySelector(":scope > .blockBody")?.append(weightsArea);
        }
      }
      area.innerHTML = "";
      if (isWeightsPage()){
        area.className = "gap10 recipeWeightsPage";
        if (weightsArea) area.append(weightsArea);
        $("recipeHeaderActions")?.replaceChildren();
        renderWeightsArea();
        return;
      }
      area.className = "gap10";
      const selected = new Set();
      const cellRefs = new Map();
      const columnSelectors = new Map();
      const rowSelectors = new Map();
      const compactMobileRecipe = layoutModeQueries.compactRecipe.matches;
      const headerActions = $("recipeHeaderActions");
      headerActions?.replaceChildren();
      if (headerActions) headerActions.hidden = false;
      // Summary/Edit is now the single mode axis on every surface: Edit *is*
      // bulk edit, so there is no second mode to be in anywhere.
      const viewMode = splitsViewMode;
      // The reworked wide grid (anything above the compact-mobile
      // breakpoint - desktop and tablet alike) has no Summary/Edit axis at
      // all: cells are always live, tracking is always available on
      // Current, and selection alone raises the edit toolbar. Compact
      // mobile keeps both modes exactly as they are.
      const reworkedGrid = !compactMobileRecipe;
      // On the compact phone view the first layer's % is auto (see
      // recomputeAutoFirstLayerPct). Recompute once per render, before the
      // layer headers read L.layerPct, so every entry path - edit, recipe
      // load, promote, page/line-type switch, a desktop->phone resize - lands
      // the derived value in the field. Mirrors how H1 is seeded.
      if (compactMobileRecipe) recomputeAutoFirstLayerPct(recipeLayers());
      // Compact phone keeps its established layer-across-the-top layout; the
      // selectable orientation applies to the full tablet/desktop matrix.
      // `reworkedGrid` continues to own interaction/toolbars, while this flag
      // owns only which axis receives the shared headers and hopper cells.
      const layersLeft = reworkedGrid && state.recipeLayerOrientation !== "top";
      const summaryView = reworkedGrid ? false : viewMode === "summary";
      // Summary's one interaction. Tracking is runtime state that the
      // planned recipe structurally cannot hold (see next-recipe.js), so
      // Next stays a read-only preview with nothing to toggle - on the
      // reworked grid the track control is simply absent there.
      const trackingView = !isNextRecipePage() && (reworkedGrid || summaryView);
      let bulkMode = reworkedGrid ? true : viewMode === "edit";
      // Typing directly into a cell needs a precise pointer. On touch it
      // never felt right at hopper-cell size, so every touch surface -
      // phones and the wide-but-touch tablet band alike - edits through the
      // panel instead, and only a real pointer device keeps the hybrid.
      // The reworked wide grid types in the cell on tablet too: "the same
      // interface as desktop" is the point of it, and a tablet cell is the
      // same size as a desktop one. Only compact mobile still edits through
      // the panel instead.
      const cellsTypeable = reworkedGrid || isDesktopLayout();
      area.dataset.recipeView = summaryView ? "summary" : "edit";
      // New CSS for the reworked grid hangs off this rather than fighting
      // the established stacked-grid rules, which stay untouched and keep
      // owning compact mobile.
      area.dataset.recipeLayout = reworkedGrid ? "transposed" : "stacked";
      area.dataset.recipeOrientation = layersLeft ? "left" : "top";
      area.dataset.recipeCells = cellsTypeable ? "typeable" : "static";
      area.classList.toggle("recipeTrackingView", trackingView);
      // Summary/Edit's control is hidden by syncRecipePageUI(), which owns
      // that flag and runs after this renderer; setRecipeViewMode behind it
      // stays in place for compact mobile, which still has both modes.
      // The cross-resin overlay exists on the typeable (pointer) grid, on
      // both pages: it shows the other page's resin per cell so Current and
      // the plan can be read against each other. The overlay toggle and
      // per-cell spans are always built when available; recipeShowCrossResinOverlay
      // only reveals them, so toggling never needs a re-render. The label
      // names whichever recipe is being overlaid.
      //
      // Compact mobile has it too, in Summary only ("compare mode"): Edit
      // already fills the cell with its own marks, and reading the two
      // recipes against each other is a tracking-time activity, which is
      // what Summary is for. There the trigger is an eye key in the header
      // cluster (the gutter corner the pointer grid uses is hidden on the
      // phone), and a cell only carries the line where the other recipe
      // actually differs - see crossDiffers in buildCell.
      const crossOverlayCompact = compactMobileRecipe && summaryView;
      const crossOverlayAvailable = reworkedGrid || cellsTypeable || crossOverlayCompact;
      const crossOverlayLabel = isNextRecipePage() ? "current" : "next";
      area.dataset.crossOverlay = (crossOverlayAvailable && recipeShowCrossResinOverlay) ? "on" : "off";
      // The compact band's arrow gives way to the code. A band is measured
      // only while it is shown (display:none has no widths to read): where
      // the code would ellipsise beside the arrow, the band goes tight and
      // CSS hides the arrow, so the code alone is what the operator reads.
      // Runs on the eye's click and once after a render that shows bands;
      // a plain layout read per band, nothing is re-rendered.
      function fitCompactCompareBands(){
        if (!crossOverlayCompact || area.dataset.crossOverlay !== "on") return;
        area.querySelectorAll(".splitCellCrossResin--foot").forEach(band=>{
          band.classList.remove("is-tight");
          const code = band.querySelector("b");
          if (code && code.scrollWidth > code.clientWidth) band.classList.add("is-tight");
        });
      }

      // Which parts of a cell keep an interaction of their own, and which
      // are just cell surface. Everything editable lives inside a field or
      // a button, so those always win - except the percentage, which is
      // wrapped in a <label> for its "%" suffix. A <label> is only a real
      // target where its field can actually be typed into (desktop Edit):
      // everywhere else the field is pointer-events:none, so a tap on the
      // number lands on the label and would otherwise be discarded - the
      // top half of the cell tracked/selected and the percentage half did
      // nothing. Judge the label by whether typing is possible, not by its
      // tag name.
      const cellFieldsTypeable = cellsTypeable && !summaryView;
      function isOwnCellInteraction(target){
        const control = target.closest("input,button,label,a,select,textarea");
        if (!control) return false;
        if (control.tagName === "LABEL") return cellFieldsTypeable;
        return true;
      }

      function toggleSelection(keys){
        const select = keys.some(key=>!selected.has(key));
        keys.forEach(key=>select ? selected.add(key) : selected.delete(key));
        updateSelectionUI();
      }

      function copyLayer(fromName, toName){
        const from = recipeLayers().find(L=>L.name===fromName);
        const to = recipeLayers().find(L=>L.name===toName);
        if (!from || !to) return;
        const historyBefore=snapshotRecipeEdit();
        for (let i=0;i<HOPPERS_PER_LAYER;i++){
          to.hoppers[i].pct = clampNum(from.hoppers[i].pct);
          to.hoppers[i].resinName = normName(from.hoppers[i].resinName);
        }
        recordRecipeEdit(historyBefore);
      }

      // The core-layer exception is isResinOnlyCopyTarget (module level, so
      // the Station executor's copyLayer applies the same rule).
      function copyLayerResinOnly(fromName, toName){
        const from = recipeLayers().find(L=>L.name===fromName);
        const to = recipeLayers().find(L=>L.name===toName);
        if (!from || !to) return;
        const historyBefore=snapshotRecipeEdit();
        for (let i=0;i<HOPPERS_PER_LAYER;i++){
          to.hoppers[i].resinName = normName(from.hoppers[i].resinName);
        }
        recordRecipeEdit(historyBefore);
      }

      // Per-layer Copy / Paste / Cancel (tablet + desktop; the compact phone
      // grid hides .splitCopyBtn and uses the Edit toolbar's Copy/Paste
      // hoppers pair instead). One button per layer, three states:
      //   nothing armed          -> every layer reads "Copy"
      //   layer X armed          -> X reads "Cancel", every other reads "Paste"
      // A paste is a single act: it disarms, so all three states collapse back
      // to "Copy" straight after. Cancel is the way out without pasting.
      // This replaces the fixed-pair "Match X" button, which hard-coded a
      // single source per layer (getLayerCopyRules); any layer can now feed
      // any other. Pasting keeps the one existing exception: 3-layer's B is
      // the core layer whose split is set independently of the skins, so a
      // paste into it carries resin only (isResinOnlyCopyTarget).
      const layerCopyButtons = new Map();
      function layerCopyDescription(name, mode, source){
        if (mode === "copy") return `Copy Layer ${name}`;
        if (mode === "cancel") return `Cancel copying Layer ${name}`;
        return isResinOnlyCopyTarget(state.lineType, name)
          ? `Paste Layer ${source}'s resin into Layer ${name} (percentages unchanged)`
          : `Paste Layer ${source} into Layer ${name}`;
      }
      // Relabels every layer's button from recipeLayerCopySource. Arming and
      // cancelling go through here rather than renderSplitsArea() so they
      // never clear the operator's cell selection - only a paste, which
      // actually changes hopper values, rebuilds the grid.
      function syncLayerCopyButtons(){
        // A line-type change can strip the armed layer out from under us.
        if (recipeLayerCopySource && !layerCopyButtons.has(recipeLayerCopySource)) recipeLayerCopySource = null;
        const source = recipeLayerCopySource;
        layerCopyButtons.forEach((button, name)=>{
          const mode = !source ? "copy" : source === name ? "cancel" : "paste";
          const description = layerCopyDescription(name, mode, source);
          button.dataset.layerCopyState = mode;
          button.textContent = mode === "copy" ? "Copy" : mode === "cancel" ? "Cancel" : "Paste";
          button.setAttribute("aria-label", description);
          button.title = description;
          // The armed layer's own header is ringed, so which layer is on the
          // clipboard is readable without hunting for the word "Cancel".
          button.closest("th")?.classList.toggle("layerCopySource", mode === "cancel");
        });
      }

      const modeBar = document.createElement("div");
      modeBar.className = "splitsBulkModeBar";
      const modeButton = document.createElement("button");
      modeButton.type = "button";
      modeButton.className = "secondary";
      modeButton.textContent = "Bulk edit";
      modeButton.setAttribute("aria-expanded", "false");
      const rearrangeButton=document.createElement("button"); rearrangeButton.type="button";
      // Rearrange is a structural Edit action, not primary navigation - it
      // lives in the Edit toolbar's secondary row on every width now,
      // alongside Clear selection/Empty cells/Reset Recipe, the same
      // bulkTextAction pill treatment they use (see the .append() near
      // splitsEditRowSecondary below). It used to split between a compact
      // mobile primary-row slot and a separate desktop-only tab strip;
      // both collapsed into this one shared placement and style.
      rearrangeButton.className="bulkTextAction splitsRearrangeAction";
      rearrangeButton.classList.toggle("active", !!hopperRearrangement?.active);
      rearrangeButton.innerHTML=`<svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><g class="rearrangeArrowDown"><path d="M8 4v16m0 0-3-3m3 3 3-3"/></g><g class="rearrangeArrowUp"><path d="M16 20V4m0 0-3 3m3-3 3 3"/></g></svg><span>${hopperRearrangement?.active?"Done":"Rearrange"}</span>`;
      rearrangeButton.setAttribute("aria-label", hopperRearrangement?.active ? "Done rearranging recipe" : "Rearrange recipe");
      rearrangeButton.title=hopperRearrangement?.active?"Done rearranging":"Rearrange recipe";
      rearrangeButton.disabled=!recipeLayers().some(L=>L.hoppers.some(h=>normName(h.resinName)||clampNum(h.pct)>0));
      rearrangeButton.setAttribute("aria-expanded", String(!!hopperRearrangement?.active));
      rearrangeButton.setAttribute("aria-pressed", String(!!hopperRearrangement?.active));
      function finishRearrangement(cancelled=false){
        if(!hopperRearrangement?.active) return;
        const historyBefore=recipeRearrangementHistoryBefore;
        if(cancelled) window.PolynHopperRearrangement.apply(recipeLayers(),hopperRearrangement.baseline);
        hopperRearrangement=null;
        recipeRearrangementHistoryBefore=null;
        if (!cancelled) recordRecipeEdit(historyBefore);
        renderSplitsArea();
        validateAndCompute();
        saveSession();
        if(!cancelled) notifyActiveJobMutation({immediate:true,kind:"rearrange-hoppers"});
      }
      exitRearrangeModeFn = () => finishRearrangement(true);
      function undoRearrangement(){
        const shot=hopperRearrangement?.undo?.pop();
        if(shot) window.PolynHopperRearrangement.apply(recipeLayers(),shot);
        if(hopperRearrangement){
          hopperRearrangement.tapSource=null;
          hopperRearrangement.undoVisibleUntil=0;
        }
        renderSplitsArea();
        validateAndCompute();
      }
      rearrangeButton.addEventListener("click",()=>{
        if(hopperRearrangement?.active){
          finishRearrangement(false);
          return;
        }
        splitsBulkModeActive = false;
        splitsSavedRecipesOpen = false;
        recipeRearrangementHistoryBefore=snapshotRecipeEdit();
        hopperRearrangement={active:true,baseline:window.PolynHopperRearrangement.snapshot(recipeLayers()),undo:[],tapSource:null};
        renderSplitsArea();
      });

      // Native HTML5 drag-and-drop (used below, on each cell) never fires
      // from a touch gesture, so rearrange mode also supports
      // tap-to-select-source, then tap-a-destination, reusing the same
      // PolynHopperRearrangement.move() call and undo/failure handling as
      // the drag path. This exists because a successful tap move re-renders
      // (clearing everything fresh) but a failed one deliberately doesn't -
      // mirroring how a failed drop leaves the table alone and only updates
      // the summary text - so the previously-selected cell's highlight has
      // to be cleared by hand instead.
      function clearTapSourceHighlight(){
        table.querySelectorAll(".rearrangeSource").forEach(el=>el.classList.remove("rearrangeSource"));
      }

      // Same three-option popup as the mobile status bar's scan shortcut,
      // not one of the mutually-exclusive expandable panels above - a
      // click here goes straight into the existing scan flow
      // (recipe-scan-ui.js's startScan, exposed via window.PolynRecipeScanUI)
      // rather than dropping a panel of its own.
      // Scan Recipe is the action a recipe workflow revolves around, so it
      // gets .recipeUtilityTab's primary sibling treatment here: the same
      // gradient button.primary uses everywhere else, plus an icon (see
      // .splitsBulkModeBar .splitsScanShortcut > summary in styles.css).
      // The same <summary> element is reused on mobile as an icon-only
      // control in the tab-row cluster (see #recipeHeaderActions in the
      // <=700px block of styles.css) - only the surrounding CSS differs.
      const scanRecipeButton = document.createElement("details");
      // recipeScanHideDesktop hides Scan Recipe specifically on real desktop
      // widths (Scan Recipe is a mobile-capture workflow - see
      // recipe-scan-native-capture.test.js); rearrangeDesktopOnly still
      // covers the narrower 701-900px band where this row renders but the
      // rest of the desktop action row is already hidden. Both are stripped
      // together below when Next's mobile view promotes this same element
      // into a primary mobile action.
      scanRecipeButton.className = "splitsScanShortcut rearrangeDesktopOnly recipeScanHideDesktop";
      scanRecipeButton.innerHTML = `
        <summary aria-label="Scan a recipe source" title="Scan a recipe source"><svg class="recipeActionIcon" viewBox="0 0 32 32" aria-hidden="true"><path d="M8 4H6a2 2 0 0 0-2 2v2"/><path d="M24 4h2a2 2 0 0 1 2 2v2"/><path d="M8 28H6a2 2 0 0 1-2-2v-2"/><path d="M24 28h2a2 2 0 0 0 2-2v-2"/><path d="M5 16h22"/></svg>Scan Recipe</summary>
        <div class="statusScanShortcutPanel">
          <button type="button" data-scan-source="job_traveler">Scan Job Traveler</button>
          <button type="button" data-scan-source="dosing_screen">Scan Dosing Screen</button>
          <button type="button" data-scan-source="heat_sheet">Scan Heat Sheet</button>
        </div>
      `;
      scanRecipeButton.querySelectorAll("[data-scan-source]").forEach(button=>{
        button.addEventListener("click", ()=>{
          scanRecipeButton.open = false;
          window.PolynRecipeScanUI?.startScan(button.dataset.scanSource);
        });
      });
      // Default Scan Action (Display settings, mobile/touch only): with a
      // specific source chosen, a tap goes straight to that scan instead of
      // opening the 3-source popup - preventDefault on the summary's own
      // click stops <details> from toggling open. "ask" (the default)
      // leaves the popup exactly as it always worked.
      scanRecipeButton.querySelector("summary")?.addEventListener("click", event=>{
        const defaultSource = state.defaultScanAction;
        if (defaultSource && defaultSource !== "ask"){
          event.preventDefault();
          window.PolynRecipeScanUI?.startScan(defaultSource);
        }
      });
      modeBar.appendChild(scanRecipeButton);
      splitsScanShortcut = scanRecipeButton;

      // Tertiary: quieter than Load Next Recipe below, text+icon only
      // until hovered (see .splitsBulkModeBar button.recipeActionTertiary).
      // Appended after the Load Next Recipe block below, so the desktop
      // action row reads Scan (primary) -> Load Next (secondary) -> Print
      // (tertiary), left to right in descending priority.
      const printButton=document.createElement("button"); printButton.type="button"; printButton.className="secondary rearrangeDesktopOnly recipeActionTertiary"; printButton.innerHTML=`<svg class="recipeActionIcon" viewBox="0 0 32 32" aria-hidden="true"><path d="M9 12V5h14v7"/><rect x="6" y="12" width="20" height="10" rx="1.5"/><path d="M9 20h14v7H9z"/></svg>Print Recipe`; printButton.disabled=!recipeLayers().some(L=>L.hoppers.some(h=>normName(h.resinName)||clampNum(h.pct)>0)) && !hasPlannedRecipe();
      printButton.addEventListener("click", openPrintRecipeDialog);

      // The deliberate bridge from planned to running. Current-page only: on
      // the Next page you are looking at the plan, so there is nothing to
      // promote into. Disabled - rather than hidden - while the plan is
      // incomplete, so the button explains itself instead of disappearing.
      // Declared outside the block (rather than only existing on Current) so
      // the mobile primary-row assembly below can reference it either way.
      let loadNextButton = null;
      if (!isNextRecipePage()){
        loadNextButton = document.createElement("button");
        loadNextButton.type = "button";
        loadNextButton.id = "loadNextRecipeBtn";
        loadNextButton.className = "secondary";
        // Secondary: the app's ordinary secondary-button look, one step
        // down from Scan Recipe's primary gradient, one step up from Print
        // Recipe's tertiary ghost treatment (see .splitsBulkModeBar
        // button.secondary in styles.css).
        // "Load Next Recipe": puts the planned Next Recipe on the line.
        // Placement is unchanged - it stays on Current, the page being
        // changed, and is still never offered on the plan itself.
        loadNextButton.innerHTML = `<svg class="recipeActionIcon" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 5v16"/><path d="M10 15l6 6 6-6"/><path d="M6 26h20"/></svg>Load Next Recipe`;
        // On mobile the header slot is icon-only; the "Load Next Recipe"
        // accessible name stays regardless of which text is on screen.
        loadNextButton.setAttribute("aria-label", "Load Next Recipe");
        const planned = hasPlannedRecipe();
        const promotable = !!window.PolynNextRecipe?.isPromotable(state.nextRecipe);
        loadNextButton.hidden = !planned;
        loadNextButton.disabled = !promotable;
        loadNextButton.title = promotable
          ? "Replace the current recipe with the planned Next Recipe"
          : "The planned recipe isn't complete yet — its percentages need to total 100%";
        loadNextButton.addEventListener("click", openLoadNextRecipeDialog);
        modeBar.appendChild(loadNextButton);
      }

      // The mirror, on the Next page only: seed the plan from what is
      // running, then edit the two or three hoppers that differ. Declared
      // outside the block for the same reason loadNextButton is - the
      // assemblies below reference it either way.
      let loadCurrentButton = null;
      if (isNextRecipePage()){
        loadCurrentButton = document.createElement("button");
        loadCurrentButton.type = "button";
        loadCurrentButton.id = "loadCurrentRecipeBtn";
        loadCurrentButton.className = "secondary";
        // Same arrow as Load Next Recipe, reversed: there it descends into
        // the line, here it lifts off it.
        loadCurrentButton.innerHTML = `<svg class="recipeActionIcon" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 27V11"/><path d="M10 17l6-6 6 6"/><path d="M6 6h20"/></svg>Load Current Recipe`;
        loadCurrentButton.setAttribute("aria-label", "Load Current Recipe");
        // Hidden rather than disabled when there is nothing to copy. Unlike
        // Load Next Recipe there is no "not complete enough yet" state to
        // explain: a plan does not have to be valid, so anything worth
        // copying can be copied.
        loadCurrentButton.hidden = !window.PolynNextRecipe?.isMeaningful(window.PolynNextRecipe?.fromCurrent(state));
        loadCurrentButton.title = "Replace the planned Next Recipe with a copy of the current one";
        loadCurrentButton.addEventListener("click", openLoadCurrentRecipeDialog);
        modeBar.appendChild(loadCurrentButton);
      }
      // Print Recipe is appended last in the mobile source row. Desktop
      // moves it into the header action group beside Summary/Edit below.
      modeBar.appendChild(printButton);

      // One inline editing surface on every screen size. Mobile previously
      // moved these controls into a modal bottom sheet, which hid the recipe
      // while values were being changed and duplicated the selection tools.
      // Keeping the tablet/desktop panel in the recipe flow lets operators
      // select, edit, and verify the cells in one view.
      const toolbar = document.createElement("div");
      toolbar.id = "splitsBulkBar";
      toolbar.className = "splitsBulkBar hide";
      toolbar.innerHTML = `
        <div class="splitsEditRow splitsEditRowPrimary">
          <label class="splitsBulkField" for="bulkResinName">
            <span>Resin name</span>
            <input id="bulkResinName" type="text" placeholder="No change" />
          </label>
          <label class="splitsBulkField splitsBulkFieldPct" for="bulkResinPct">
            <span>Percentage</span>
            <span class="splitsBulkPctInput">
              <input id="bulkResinPct" type="text" inputmode="decimal" placeholder="No change" />
              <span>%</span>
            </span>
          </label>
          <button id="applyBulkSplit" type="button" class="secondary" data-button-kind="action" data-button-variant="primary" data-button-size="small" disabled>Apply</button>
        </div>
        <div class="splitsEditRow splitsEditRowSecondary">
          <div class="recipeEditHistory" role="group" aria-label="Recipe edit history">
            <button id="recipeUndo" type="button" class="recipeHistoryAction" data-button-kind="icon" data-button-size="small" aria-label="Undo recipe change" title="Undo" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7 4 12l5 5M4 12h9a6 6 0 1 1 0 12"/></svg><span>Undo</span></button>
            <button id="recipeRedo" type="button" class="recipeHistoryAction" data-button-kind="icon" data-button-size="small" aria-label="Redo recipe change" title="Redo" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 7 5 5-5 5m5-5h-9a6 6 0 1 0 0 12"/></svg><span>Redo</span></button>
          </div>
          <div class="splitsBulkActions">
            <div id="splitSelectionStatus" class="srOnly tiny splitsSelectionStatus" role="status" aria-live="polite">No hoppers selected</div>
            <button id="clearSplitSelection" type="button" class="bulkTextAction" data-button-kind="action" data-button-variant="quiet" data-button-size="small" aria-label="Clear selection" title="Clear selection"><svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="11" height="11" rx="1"/><path d="m14 14 6 6m0-6-6 6"/></svg><span>Clear selection</span></button>
          </div>
          <button id="clearSelectedCells" type="button" class="bulkTextAction" data-button-kind="action" data-button-variant="quiet" data-button-size="small" aria-label="Empty selected cells" title="Empty selected cells" disabled><svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM9 4v16m6-16v16M4 9h16m-16 6h16"/><path d="m8 8 8 8m0-8-8 8"/></svg><span>Empty cells</span></button>
          <button id="copySelectedCells" type="button" class="bulkTextAction recipeCellClipboardAction" data-button-kind="action" data-button-variant="quiet" data-button-size="small" aria-label="Copy selected hoppers" title="Copy selected hoppers" disabled><svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg><span>Copy hoppers</span></button>
          <button id="pasteSelectedCells" type="button" class="bulkTextAction recipeCellClipboardAction" data-button-kind="action" data-button-variant="quiet" data-button-size="small" aria-label="Paste hoppers" title="Paste hoppers" disabled><svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/></svg><span>Paste hoppers</span></button>
          <button id="resetAllSplits" type="button" class="danger" data-button-kind="action" data-button-variant="danger" data-button-size="small" aria-label="Reset recipe" title="Reset recipe"><svg class="recipeEditActionIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0 1.2 4.2"/><path d="M20 4v7h-7"/></svg><span>Reset Recipe</span></button>
        </div>
      `;

      // Summary's counterpart to the Edit panel: tracking is the only thing
      // Summary selects, so the only bulk action it needs is a way to drop
      // that selection again. Cleared here rather than only from Timeline's
      // Reset tracking, which is a long way from the cells being tapped.
      const trackingBar = document.createElement("div");
      trackingBar.id = "splitsTrackingBar";
      trackingBar.className = "splitsTrackingBar";
      trackingBar.innerHTML = `
        <div id="splitsTrackingStatus" class="tiny splitsSelectionStatus" role="status" aria-live="polite">No hoppers tracked</div>
        <button id="clearSplitTracking" type="button" class="bulkTextAction" disabled>Clear tracking</button>
      `;
      const trackingStatus = trackingBar.querySelector("#splitsTrackingStatus");
      const clearTrackingButton = trackingBar.querySelector("#clearSplitTracking");
      // Timeline's own Reset tracking control already covers this - mobile
      // drops the duplicate action entirely rather than finding it a home
      // in the primary row, and keeps only the aria-live tracked count
      // (see .splitsTrackingBar.mobileTrackContext below).
      clearTrackingButton.hidden = compactMobileRecipe;
      function trackedHopperCount(){
        return recipeLayers().reduce((total,L)=>total + L.hoppers.filter(h=>h.track).length, 0);
      }
      function updateTrackingUI(){
        const count = trackedHopperCount();
        trackingStatus.textContent = count === 0
          ? "No hoppers tracked"
          : `${count} hopper${count === 1 ? "" : "s"} tracked`;
        clearTrackingButton.disabled = count === 0;
        updateInteractionHint?.();
      }
      // Pump-off rides along, exactly as Timeline's Reset tracking does: an
      // untracked hopper that stayed "pumped off" is runtime state with
      // nothing left to describe.
      clearTrackingButton.addEventListener("click",()=>{
        if (!trackedHopperCount()) return;
        if (!confirm("Untrack every hopper and clear their Pump off status?")) return;
        recipeLayers().forEach(L=>L.hoppers.forEach(hopper=>{
          hopper.track = false;
          hopper.pumpOff = false;
          delete hopper.pumpOffAt;
        }));
        cellRefs.forEach(ref=>ref.refreshCellState());
        updateTrackingUI();
        validateAndCompute({ sync: true, immediate: true, kind: "tracking" });
        saveSession();
      });

      const mobileRearrangeContext=document.createElement("div");
      mobileRearrangeContext.className="mobileRearrangeContext";
      mobileRearrangeContext.hidden=true;
      mobileRearrangeContext.innerHTML=`
        <button type="button" class="mobileRearrangeCancel">Cancel</button>
        <strong class="mobileRearrangePrompt" role="status" aria-live="polite">Tap a hopper to move</strong>
        <button type="button" class="mobileRearrangeDone">Done</button>`;
      function updateMobileRearrangePrompt(message=""){
        const source=hopperRearrangement?.tapSource;
        mobileRearrangeContext.querySelector(".mobileRearrangePrompt").textContent=message||(
          source ? `Move ${hopperBadgeLabel(source.layer,source.index)} where?` : "Tap a hopper to move"
        );
      }

      // Recipe Setup's own copy of the shared recipe list (see
      // renderSplitsSavedRecipes) - same service/cache, same Load/Update/
      // Rename/Duplicate/Favorite/Delete actions, just a closer-to-the-work
      // entry point. One panel serves every width now, reached through the
      // Recipe Book tab like Current/Next/Weights. Both widths now use the
      // same select-a-row-then-act model: desktop acts from
      // .splitsSavedRecipesActions in the title row, phones from
      // #mobileSavedRecipesActions just under the search field (see
      // wireMobileSavedRecipeActions). Each width keeps its own list
      // (#splitsSavedRecipesList / #mobileSavedRecipesList) and CSS shows
      // only the pair that matches the current width.
      const savedRecipesPanel = document.createElement("div");
      savedRecipesPanel.id = "splitsSavedRecipesPanel";
      savedRecipesPanel.className = "splitsSavedRecipesPanel hide";
      savedRecipesPanel.innerHTML = `
        <div class="workspaceConfigurationSectionTitle">
          <div>
            <strong>Recipe Book</strong>
            <small>Shared recipes for this RT Sync workspace.</small>
          </div>
          <div class="splitsSavedRecipesActions">
            <button id="splitsSaveRecipe" class="secondary" type="button">Save Current Recipe</button>
            <button id="splitsSaveNextRecipe" class="secondary" type="button">Save Next Recipe</button>
            <button id="splitsLoadRecipe" class="primary" type="button" disabled>Load</button>
            <button id="splitsUpdateRecipe" class="secondary" type="button" disabled>Update</button>
            <details class="workspaceConfigurationOverflow overflow-disabled" id="splitsRecipeOverflow">
              <summary aria-label="More actions for the selected recipe">⋯</summary>
              <div class="workspaceConfigurationOverflowMenu">
                <button id="splitsRenameRecipe" type="button" class="secondary">Rename</button>
                <button id="splitsDuplicateRecipe" type="button" class="secondary">Duplicate</button>
                <button id="splitsFavoriteRecipe" type="button" class="secondary">Favorite</button>
                <button id="splitsDeleteRecipe" type="button" class="danger">Delete</button>
              </div>
            </details>
          </div>
          <label class="mobileSavedRecipesSearch"><span class="srOnly">Search saved recipes</span><input id="mobileSavedRecipesSearch" type="search" placeholder="Search recipes" autocomplete="off" /></label>
        </div>
        <div class="mobileSavedRecipesActions" id="mobileSavedRecipesActions" role="group" aria-label="Actions for the selected recipe">
          <button id="mobileSavedRecipeLoadAction" type="button" disabled>Load</button>
          <button id="mobileSavedRecipeUpdateAction" type="button" disabled>Update</button>
          <button id="mobileSavedRecipeRenameAction" type="button" disabled>Rename</button>
          <button id="mobileSavedRecipeDuplicateAction" type="button" disabled>Duplicate</button>
          <button id="mobileSavedRecipeDeleteAction" type="button" class="danger" disabled>Delete</button>
        </div>
        <div id="splitsSavedRecipesStatus" class="muted" role="status" hidden></div>
        <div id="mobileSavedRecipesStatus" class="mobileSavedRecipesStatus" role="status" hidden></div>
        <div id="splitsSavedRecipesList" class="workspaceConfigurationList"></div>
        <div id="mobileSavedRecipesList" class="mobileSavedRecipesList"></div>
      `;
      savedRecipesPanel.querySelector("#splitsSaveRecipe").addEventListener("click", ()=>openWorkspaceConfigurationDialog("save-recipe"));
      const saveNextRecipeButton=savedRecipesPanel.querySelector("#splitsSaveNextRecipe");
      saveNextRecipeButton.disabled=!window.PolynNextRecipe?.isMeaningful(state.nextRecipe);
      saveNextRecipeButton.title=saveNextRecipeButton.disabled?"Create a Next Recipe before saving it":"Save the planned Next Recipe to this workspace";
      saveNextRecipeButton.addEventListener("click", ()=>openWorkspaceConfigurationDialog("save-next-recipe"));
      // Weight Profiles is the Recipe Book's second section. It is the same
      // real #setupWeightProfilesBlock element Line Setup uses - moved, not
      // cloned - so its Save/Load/Update/Rename/Duplicate/Delete wiring and
      // its element IDs keep a single owner. Both types are shared
      // workspace_configurations; the Book is where saved configurations
      // live, whichever kind they are.
      if (reworkedGrid && profilesBlock){
        profilesBlock.open = true;
        profilesBlock.hidden = false;
        profilesBlock.classList.add("savedRecipesProfilesSection");
        savedRecipesPanel.append(profilesBlock);
      }
      const mobileSavedRecipesSearchInput=savedRecipesPanel.querySelector("#mobileSavedRecipesSearch");
      mobileSavedRecipesSearchInput.value=splitsSavedRecipesSearch;
      mobileSavedRecipesSearchInput.addEventListener("input",event=>{
        splitsSavedRecipesSearch=event.target.value;
        renderSplitsSavedRecipes(lineSync?.getState?.()||{});
      });
      function setSavedRecipesOpen(open){
        savedRecipesPanel.classList.toggle("hide", !open);
        splitsSavedRecipesOpen = !!open;
      }

      // Mobile folds the page actions up into the tab row itself (see
      // #recipeHeaderActions in the <=700px block of styles.css) rather than
      // spending a whole row on a bar below the matrix: Scan and the page's
      // own Load action become icon-only buttons sitting beside the icon
      // tabs, next to the Edit/Done pencil. The same real button elements
      // are moved (not rebuilt), so every existing handler stays intact.
      // Print is dropped entirely on mobile - a phone can't print - and
      // stays a desktop-only header action below.
      if (compactMobileRecipe){
        scanRecipeButton.classList.remove("rearrangeDesktopOnly", "recipeScanHideDesktop");
        scanRecipeButton.classList.add("mobileScanIconAction");
        headerActions?.append(scanRecipeButton);
        // Keep each Load button's icon markup (unlike the old text-only
        // primary row) - the header slot is icon-only and the full
        // "Load Next Recipe" / "Load Current Recipe" aria-label set above
        // remains the accessible name.
        if (!isNextRecipePage()){
          if (loadNextButton){
            loadNextButton.classList.add("recipeHeaderMobileAction");
            headerActions?.append(loadNextButton);
          }
        }else if (loadCurrentButton){
          loadCurrentButton.classList.add("recipeHeaderMobileAction");
          headerActions?.append(loadCurrentButton);
        }
        // Compare: the phone's cross-resin overlay toggle, an eye between
        // Load and the pencil. Built on every compact render - Edit included,
        // where it is merely disabled - so the key row never reflows when
        // the mode flips. Same flag and same data attribute as the pointer
        // grid's corner toggle, so the two never disagree, and like it the
        // click reveals what is already built rather than re-rendering.
        // On Current it needs a plan to compare against; on Next the live
        // recipe is always a valid counterpart.
        const compareButton = document.createElement("button");
        compareButton.type = "button";
        compareButton.id = "mobileCompareRecipeButton";
        compareButton.className = "recipeHeaderMobileAction mobileCompareAction";
        compareButton.innerHTML =
          '<svg class="recipeActionIcon" viewBox="0 0 24 24" aria-hidden="true">' +
            '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/>' +
            '<circle cx="12" cy="12" r="3"/>' +
          '</svg>';
        const compareUsable = crossOverlayCompact && (isNextRecipePage() || hasPlannedRecipe());
        compareButton.disabled = !compareUsable;
        compareButton.setAttribute("aria-disabled", String(!compareUsable));
        const syncCompareButton = ()=>{
          const on = crossOverlayAvailable && recipeShowCrossResinOverlay;
          const label = `${on ? "Hide" : "Show"} ${crossOverlayLabel} resin`;
          compareButton.classList.toggle("on", on);
          compareButton.setAttribute("aria-pressed", String(on));
          compareButton.setAttribute("aria-label", label);
          compareButton.title = compareUsable
            ? label
            : (crossOverlayCompact ? "Plan a Next Recipe to compare against" : "Compare is available in Summary view");
        };
        syncCompareButton();
        compareButton.addEventListener("click", ()=>{
          if (!compareUsable) return;
          recipeShowCrossResinOverlay = !recipeShowCrossResinOverlay;
          area.dataset.crossOverlay = recipeShowCrossResinOverlay ? "on" : "off";
          syncCompareButton();
          fitCompactCompareBands();
        });
        headerActions?.append(compareButton);
      }else{
        // Current/Next and Print are ordinary app buttons in the header.
        // The left border on recipeHeaderActions separates page actions from
        // the Summary/Edit view choice without creating another toolbar row.
        loadNextButton?.classList.add("recipeHeaderAction");
        loadCurrentButton?.classList.add("recipeHeaderAction");
        printButton.classList.remove("recipeActionTertiary");
        printButton.classList.add("secondary", "recipeHeaderAction");
        if (loadNextButton) headerActions?.append(loadNextButton);
        if (loadCurrentButton) headerActions?.append(loadCurrentButton);
        headerActions?.append(printButton);
      }
      // Rearrange keeps its real element (and therefore every handler wired
      // to it above) - only placed once it has a home. It LEADS the
      // right-anchored pill, ahead of Undo/Redo, so the row reads
      // Rearrange / Undo / Redo / Clear / Empty / Reset. Leading it means
      // its wider mode form (Done + a Cancel button appearing beside it)
      // grows the pill leftwards from its own end and leaves every other
      // button where it was.
      const editSecondaryRow = toolbar.querySelector(".splitsEditRowSecondary");
      editSecondaryRow?.prepend(rearrangeButton);
      if (reworkedGrid && hopperRearrangement?.active){
        const cancelRearrange = document.createElement("button");
        cancelRearrange.type = "button";
        cancelRearrange.className = "bulkTextAction splitsRearrangeCancel";
        cancelRearrange.textContent = "Cancel";
        cancelRearrange.setAttribute("aria-label", "Cancel rearranging");
        cancelRearrange.title = "Discard every move and restore the recipe as it was";
        cancelRearrange.addEventListener("click", ()=>finishRearrangement(true));
        rearrangeButton.after(cancelRearrange);
      }

      // Percentage problems are not printed here. They are conditions of the
      // recipe, not of this render, so they belong in the notification bell
      // (see attentionFacts.recipe / attentionFacts.nextRecipe) where they
      // resolve on their own - an inline message that appears and disappears
      // moves the whole working surface underneath the operator's hands.
      if (!compactMobileRecipe){
        // Summary and Edit each get one panel in this slot, never both -
        // trackingView and bulkMode are mutually exclusive by construction.
        if (trackingView) area.append(trackingBar);
      }
      // Edit stays in the recipe workspace on phones too. In Summary this
      // element is hidden, so it costs no space until the operator asks for
      // editing controls.
      area.append(toolbar);
      area.append(savedRecipesPanel);
      // Sibling of the panel, not a child. As a child it had to span every
      // grid row (grid-row:1/-1) to sit alongside a list of unknown length,
      // and a grid item spanning multiple tracks inflates those tracks to fit
      // itself - so selecting a recipe grew the preview, grew row 1 with it,
      // and pushed the list down past the preview's own bottom edge. As a
      // sibling in the page's two-column grid the panel keeps normal block
      // flow and nothing can push it.
      const configurationPreview = document.createElement("aside");
      configurationPreview.id = "splitsConfigurationPreview";
      configurationPreview.className = "splitsConfigurationPreview";
      configurationPreview.setAttribute("aria-live", "polite");
      area.append(configurationPreview);
      // Desktop has no lower recipe-action row: Load and Print moved to the
      // header, and Scan remains a mobile capture workflow.

      // No standalone rearrange bar: the edit toolbar is always visible on
      // the reworked grid, so the mode reports itself through the controls
      // already there - the Rearrange button becomes a highlighted Done with
      // Cancel beside it, Undo repoints to the move stack, and the
      // interaction hint carries the guidance text.

      // A vertical rail of per-layer buttons, sitting to the right of the
      // table (see .splitsMobileLayerLayout below) rather than a pager row
      // above it - direct tap to any layer, no prev/next stepping needed.
      const mobileLayerNav = document.createElement("div");
      mobileLayerNav.className = "splitsMobileLayerRail";
      mobileLayerNav.setAttribute("role", "group");
      mobileLayerNav.setAttribute("aria-label", "Choose layer");
      const layerNames = recipeLayers().map(L=>L.name);
      let activeMobileLayer = layerNames.includes(lastActiveMobileLayer) ? lastActiveMobileLayer : (layerNames[0] || "");

      const mobileLayerButtonEls = new Map();
      recipeLayers().forEach(L=>{
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "splitsMobileLayerRailBtn";
        btn.textContent = L.name;
        btn.setAttribute("aria-pressed", "false");
        btn.addEventListener("click", ()=> showMobileLayer(L.name));
        mobileLayerButtonEls.set(L.name, btn);
        mobileLayerNav.appendChild(btn);
      });

      const scroll = document.createElement("div");
      scroll.className = "splitsMatrixScroll";
      const frame = document.createElement("div");
      frame.className = "splitsMatrixFrame";
      // Desktop keeps a five-layer-wide frame even for a one- or three-layer
      // recipe. Expose the active count so CSS can treat only the genuinely
      // unused portion as a quiet background surface; the table itself and
      // all touch layouts remain unchanged.
      frame.dataset.layerCount = String(layerNames.length);
      const table = document.createElement("table");
      table.className = "splitsMatrix";
      table.classList.toggle("compactMobileRecipe", compactMobileRecipe);

      const thead = document.createElement("thead");
      const headerRow = document.createElement("tr");
      const corner = document.createElement("th");
      corner.scope = "col";
      corner.className = "splitRowCorner";
      // The gutter column itself is now permanent (styles.css) at every
      // width that ever showed it, so its column width never depends on
      // this text - only the label does. Row selection is an Edit-only
      // feature, so Summary leaves this quiet rather than naming a control
      // that isn't there; the row numbers below stay put either way.
      //
      // On the typeable grid the corner instead holds the overlay toggle for
      // the cross-resin overlay (replacing the "Select row" caption, which is
      // only ever a label - the numbered buttons below still select).
      if (crossOverlayAvailable && !crossOverlayCompact){
        const overlayToggle = document.createElement("button");
        overlayToggle.type = "button";
        overlayToggle.className = "splitCrossOverlayToggle";
        const syncOverlayToggle = ()=>{
          const on = recipeShowCrossResinOverlay;
          const label = `${on ? "Hide" : "Show"} ${crossOverlayLabel} resin`;
          overlayToggle.classList.toggle("on", on);
          overlayToggle.setAttribute("aria-pressed", String(on));
          overlayToggle.setAttribute("aria-label", label);
          overlayToggle.title = label;
        };
        // Two overlapping rounded cards, not an eye: the toggle reveals the
        // counterpart page's resin alongside this one, and an eye reads as
        // visibility rather than "another related view shown together".
        // One glyph serves both states - only .on's colour (below) changes.
        overlayToggle.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
            '<rect x="8" y="3" width="13" height="13" rx="3"/>' +
            '<rect x="3" y="8" width="13" height="13" rx="3"/>' +
          '</svg>';
        syncOverlayToggle();
        overlayToggle.addEventListener("click", ()=>{
          recipeShowCrossResinOverlay = !recipeShowCrossResinOverlay;
          area.dataset.crossOverlay = recipeShowCrossResinOverlay ? "on" : "off";
          syncOverlayToggle();
        });
        corner.appendChild(overlayToggle);
      } else {
        corner.textContent = summaryView ? "" : "Select row";
      }
      headerRow.appendChild(corner);

      // Layer headers and hopper-position headers are built the same way in
      // both orientations - only which axis they land on changes. Layers
      // Left makes a layer a row and a hopper position a column; Layers Top
      // makes a layer a column and a hopper position a row.
      function buildLayerHeader(L){
        const th = document.createElement("th");
        th.scope = layersLeft ? "row" : "col";
        th.className = "splitLayerHeader";
        th.dataset.layerColumn = L.name;

        // Same array recipeLayers() feeds the render loop, so identity holds.
        const autoLayers = recipeLayers();
        const isFirstLayer = autoLayers[0] === L;
        // The compact phone view derives the first layer's % (see
        // recomputeAutoFirstLayerPct); with one layer there is nothing to
        // derive, so it stays a normal field.
        const autoFirstLayer = compactMobileRecipe && isFirstLayer && autoLayers.length > 1;

        const title = document.createElement("button");
        title.type = "button";
        title.className = "splitLayerTitle";
        title.textContent = L.name;
        title.title = `Select or clear all Layer ${L.name} hoppers`;
        title.setAttribute("aria-pressed", "false");
        title.addEventListener("click",()=>{
          if (!bulkMode) return;
          toggleSelection(Array.from({length:HOPPERS_PER_LAYER}, (_,hi)=>`${L.name}:${hi}`));
        });
        columnSelectors.set(L.name, title);
        // The layer letter is a 64px watermark that the percentage field
        // sits on top of, so on its own it is a partly-occluded target.
        // In Edit view the whole header cell selects the column instead;
        // the letter's own handler above still runs for a direct hit (the
        // closest("button") guard here stops it counting twice), and the
        // percentage field and Copy/Paste button keep their own behavior.
        th.addEventListener("click", event=>{
          if (!bulkMode || hopperRearrangement?.active) return;
          if (event.target.closest("input,button,label,a,select,textarea")) return;
          toggleSelection(Array.from({length:HOPPERS_PER_LAYER}, (_,hi)=>`${L.name}:${hi}`));
        });

        const pctWrap = document.createElement("label");
        pctWrap.className = "splitLayerPct";
        const pctInput = document.createElement("input");
        pctInput.id = `lp_${L.name}`;
        pctInput.type = "text";
        pctInput.inputMode = "decimal";
        pctInput.placeholder = "0";
        pctInput.value = String(clampNum(L.layerPct));
        pctInput.setAttribute("aria-label", `Layer ${L.name} percentage`);
        // Summary is strictly read-only: the layer percentage and the
        // Copy / Paste button below are recipe edits like any other, so
        // neither is reachable until Edit view is on.
        if(hopperRearrangement?.active || summaryView) pctInput.disabled=true;
        if (autoFirstLayer){
          // Mirrors H1: not entered, shown read-only, held at 100 minus the
          // other layers by recomputeAutoFirstLayerPct.
          pctInput.readOnly = true;
          pctInput.title = "Auto (100% minus the other layers)";
        }
        const pctUnit = document.createElement("span");
        pctUnit.textContent = "%";
        pctWrap.append(pctInput, pctUnit);

        const headerMain = document.createElement("div");
        headerMain.className = "splitLayerMain";
        headerMain.append(title, pctWrap);

        th.append(headerMain);

        // Copy / Paste / Cancel - see syncLayerCopyButtons, which owns the
        // label and state of every one of these. A single-layer line has
        // nothing to copy between, so it gets no button at all (.noCopy,
        // exactly as before, when a layer without a copy rule got none).
        const canCopy = recipeLayers().length > 1;
        th.classList.toggle("noCopy", !canCopy);
        if (canCopy){
          const copyButton = document.createElement("button");
          copyButton.type = "button";
          copyButton.className = "copyBtn splitCopyBtn";
          copyButton.dataset.layerCopyTarget = L.name;
          copyButton.addEventListener("click",()=>{
            if (!recipeLayerCopySource){
              recipeLayerCopySource = L.name;
              syncLayerCopyButtons();
              return;
            }
            if (recipeLayerCopySource === L.name){
              recipeLayerCopySource = null;
              syncLayerCopyButtons();
              return;
            }
            const fromName = recipeLayerCopySource;
            if (isResinOnlyCopyTarget(state.lineType, L.name)) copyLayerResinOnly(fromName, L.name);
            else copyLayer(fromName, L.name);
            // One paste per copy: disarming here is what returns every layer
            // to "Copy" on the re-render below, so the grid is never left
            // sitting in a half-armed state the operator has to clear.
            recipeLayerCopySource = null;
            renderSplitsArea();
            validateAndCompute({ sync: true });
            saveSession();
          });
          layerCopyButtons.set(L.name, copyButton);
          th.appendChild(copyButton);
        }

        // Always-present running total for this layer's hoppers - live
        // working data, not a validation message. It never appears/
        // disappears (that was the old layout-shift bug); only its colour
        // changes on Current when the total is off. The verbose "why" -
        // which layer, expected 100%, Current vs Next - lives in the
        // notification bell (see attentionFacts.recipe/nextRecipe), not here.
        const hopperTotal = document.createElement("div");
        hopperTotal.id = `hopperTotal_${L.name}`;
        hopperTotal.className = "splitColumnTotal";
        th.appendChild(hopperTotal);

        pctInput.addEventListener("input",(e)=>{
          beginRecipeEditInput();
          const accepted = acceptNumericInput(
            e.target,
            { min: 0, max: 100, label: `Layer ${L.name} percentage` },
            value => { L.layerPct = value; }
          );
          if (!accepted) return;
          // Editing any other layer on the phone re-derives the first layer
          // and repaints its (read-only) field, before validation reads the
          // totals - so the "layers must total 100%" error can't fire from a
          // normal edit.
          if (compactMobileRecipe && !isFirstLayer && autoLayers.length > 1){
            recomputeAutoFirstLayerPct(autoLayers);
            const firstInput = table.querySelector(`#lp_${autoLayers[0].name}`);
            if (firstInput) firstInput.value = String(clampNum(autoLayers[0].layerPct));
          }
          updateLayerMetaDisplays();
          updateHopperTotals();
          validateAndCompute({ sync: true });
          saveSession();
        });
        pctInput.addEventListener("change",finishRecipeEditInput);
        pctInput.addEventListener("blur",finishRecipeEditInput);

        return th;
      }

      function buildPositionHeader(hi){
        const rowHeader = document.createElement("th");
        rowHeader.scope = layersLeft ? "col" : "row";
        rowHeader.className = "splitRowHeader mono";
        const rowSelect = document.createElement("button");
        rowSelect.type = "button";
        rowSelect.className = "splitRowSelect mono";
        rowSelect.textContent = hopperPositionLabel(hi);
        rowSelect.title = `Select or clear hopper ${hopperPositionLabel(hi)} across all layers`;
        rowSelect.setAttribute("aria-label", `Select hopper ${hopperPositionLabel(hi)} across all layers`);
        rowSelect.setAttribute("aria-pressed", "false");
        rowSelect.addEventListener("click",()=>{
          if (!bulkMode) return;
          toggleSelection(recipeLayers().map(L=>`${L.name}:${hi}`));
        });
        rowSelectors.set(hi, rowSelect);
        rowHeader.appendChild(rowSelect);
        return rowHeader;
      }

      // One edit can move another hopper's blend: every field of the layer
      // but the one being typed in shows what the layer now holds.
      function repaintLayerBlends(L, typingIn = -1){
        L.hoppers.forEach((hopper, i)=>{
          const ref = cellRefs.get(`${L.name}:${i}`);
          if (!ref) return;
          const pct = clampNum(hopper.pct);
          if (i !== typingIn) ref.pctInput.value = pct === 0 && !normName(hopper.resinName) ? "" : String(pct);
          ref.refreshCellState();
        });
      }

      function buildCell(L, li, hi){
          const hopper = L.hoppers[hi];
          const key = `${L.name}:${hi}`;
          const td = document.createElement("td");
          td.className = "splitMatrixCell";
          td.dataset.layerColumn = L.name;
          if(hopperRearrangement?.active){
            const destination={layer:L.name,index:hi};
            const label=hopperBadgeLabel(L.name,hi);
            const hasAssignment=()=>!!normName(hopper.resinName)||clampNum(hopper.pct)>0;
            function completeMove(source,result){
              hopperRearrangement.tapSource=null;
              if(!result.ok){
                clearTapSourceHighlight();
                const message=result.reason==="invalid"?"Move rejected: percentages would be invalid.":"No move made.";
                summary.textContent=message;
                updateMobileRearrangePrompt(message);
                return;
              }
              hopperRearrangement.undo.push(result.before);
              hopperRearrangement.lastMoveLabel=`Moved ${hopperBadgeLabel(source.layer,source.index)} → ${label}`;
              hopperRearrangement.undoVisibleUntil=Date.now()+5000;
              renderSplitsArea();
              validateAndCompute();
            }
            function activateCell(){
              const current=hopperRearrangement.tapSource;
              if(current&&current.layer===L.name&&current.index===hi){
                hopperRearrangement.tapSource=null;
                td.classList.remove("rearrangeSource");
                td.setAttribute("aria-pressed","false");
                updateMobileRearrangePrompt();
                return;
              }
              if(!current){
                if(!hasAssignment()) return;
                clearTapSourceHighlight();
                hopperRearrangement.tapSource=destination;
                td.classList.add("rearrangeSource");
                td.setAttribute("aria-pressed","true");
                updateMobileRearrangePrompt();
                return;
              }
              completeMove(current,window.PolynHopperRearrangement.move(recipeLayers(),current,destination));
            }
            td.draggable=!compactMobileRecipe;
            td.tabIndex=0;
            td.classList.add("rearrangeTarget");
            td.setAttribute("role","button");
            td.setAttribute("aria-label",`${label}: select as rearrange source or destination`);
            td.setAttribute("aria-pressed","false");
            td.addEventListener("dragstart",event=>{
              if(!hasAssignment()){event.preventDefault();return;}
              hopperRearrangement.tapSource=null;
              clearTapSourceHighlight();
              hopperRearrangement.drag=destination;
              td.classList.add("rearrangeSource");
              td.setAttribute("aria-pressed","true");
              event.dataTransfer.effectAllowed="move";
            });
            td.addEventListener("dragend",()=>{
              hopperRearrangement.drag=null;
              td.classList.remove("rearrangeSource");
              td.setAttribute("aria-pressed","false");
            });
            td.addEventListener("dragover",event=>{if(hopperRearrangement.drag){event.preventDefault();td.classList.add("rearrangeOver");}});
            td.addEventListener("dragleave",()=>td.classList.remove("rearrangeOver"));
            td.addEventListener("drop",event=>{
              event.preventDefault();
              td.classList.remove("rearrangeOver");
              const source=hopperRearrangement.drag;
              if(source) completeMove(source,window.PolynHopperRearrangement.move(recipeLayers(),source,destination));
            });
            td.addEventListener("click",event=>{
              if(event.target.closest("button,a")) return;
              activateCell();
            });
            td.addEventListener("keydown",event=>{
              if(event.key!=="Enter"&&event.key!==" ") return;
              event.preventDefault();
              activateCell();
            });
          }

          const cellHeader = document.createElement("div");
          cellHeader.className = "splitCellHeader";
          const hopperName = document.createElement("span");
          hopperName.id = hopperNameId(L.name, hi);
          hopperName.className = "splitCellHopperName mono";
          hopperName.textContent = hopperBadgeLabel(L.name, hi);
          cellHeader.append(hopperName);

          // The other page's resin for this same position, as a small
          // right-aligned "<current|next> / <code>" overlay. Built whenever
          // the overlay is available and that position holds something; CSS
          // reveals it only while the overlay toggle is on
          // (#splitsArea[data-cross-overlay="on"]).
          //
          // Whether the two recipes differ here is decided by keyName() on
          // both sides - the same trim/collapse/uppercase the grid keys its
          // own resins by - so a case-only respelling is not a change, and
          // an emptied or newly filled hopper is. Every surface prints ONLY
          // the differing hoppers - on the pointer grid as an accent chip in
          // the header slot it already owned, on compact Summary as a band
          // at the cell's foot - so unchanged hoppers render exactly as
          // they do with the overlay off, and the changes are what stands
          // out. (The pointer grid once printed every counterpart code with
          // no highlight; read across a whole line, that made the changes
          // the hardest thing to find.) The flag is fixed at build time: on
          // the typeable grid a resin typed into a cell is followed by the
          // re-render that rebuilds it, and in compact Summary nothing in
          // the cell is typeable.
          const crossResin = crossOverlayAvailable ? otherRecipeResinAt(li, hi) : "";
          const crossDiffers = crossOverlayAvailable && keyName(crossResin) !== keyName(hopper.resinName);
          td.classList.toggle("cross-differs", crossDiffers);
          let crossOverlay = null;
          if (crossDiffers){
            crossOverlay = document.createElement("span");
            crossOverlay.className = crossOverlayCompact ? "splitCellCrossResin splitCellCrossResin--foot" : "splitCellCrossResin";
            crossOverlay.setAttribute("aria-hidden", "true");
            const tag = document.createElement("em");
            tag.textContent = crossOverlayLabel;
            // The compact band shares one line with the code in a cell ~76px
            // wide at five layers, and even "NEXT" pushed a six-letter code
            // into an ellipsis on a real phone. The tag is an arrow instead:
            // "\u2192 MS0400" on Current is where the hopper is going,
            // "\u2190 A0301" on Next is where it is coming from. The title and
            // the eye's label keep the full words. If the code still cannot
            // fit beside the arrow, fitCompactCompareBands drops the arrow.
            if (crossOverlayCompact) tag.textContent = crossOverlayLabel === "current" ? "\u2190" : "\u2192";
            const value = document.createElement("b");
            // An emptied hopper reads "next —", the empty cell's own placeholder.
            value.textContent = crossResin || "\u2014";
            crossOverlay.append(tag, value);
            crossOverlay.title = `${crossOverlayLabel === "current" ? "Currently loaded" : "Planned"} in ${hopperBadgeLabel(L.name, hi)}: ${crossResin || "nothing"}`;
            if (!crossOverlayCompact) cellHeader.append(crossOverlay);
          }

          const editor = document.createElement("div");
          editor.className = "splitCellEditor";

          const cellTop = document.createElement("div");
          cellTop.className = "splitCellTop";
          const selector = document.createElement("input");
          selector.type = "checkbox";
          selector.className = "splitCellSelector";
          selector.setAttribute("aria-label", `Select ${hopperBadgeLabel(L.name, hi)} for bulk edit`);

          const resinInput = document.createElement("input");
          resinInput.id = `r_${L.name}_${hi}`;
          resinInput.className = "resinNameInput";
          resinInput.type = "text";
          resinInput.value = hopper.resinName || "";
          resinInput.setAttribute("aria-label", `${hopperBadgeLabel(L.name, hi)} resin name`);
          attachResinAutocomplete(resinInput);
          // Touch surfaces never type in a cell, so they render the resin as
          // real text instead of a single-line field. Resin codes run to 14+
          // characters ("EXXON LD105.30", "00328 nexxstar") and an <input>
          // can only ellipsis them away at phone column widths; a span wraps
          // and stays readable. Kept in sync from refreshCellState(), the
          // one funnel every write path already goes through.
          const resinText = document.createElement("span");
          resinText.className = "splitCellResinText";
          resinText.setAttribute("aria-hidden", "true");
          cellTop.append(selector, resinInput, resinText);

          const controls = document.createElement("div");
          controls.className = "splitCellControls";
          const pctWrap = document.createElement("label");
          pctWrap.className = "splitPctControl";
          const pctInput = document.createElement("input");
          pctInput.id = `p_${L.name}_${hi}`;
          pctInput.className = "splitInput";
          pctInput.type = "text";
          pctInput.inputMode = "decimal";
          pctInput.placeholder = "—";
          pctInput.value = clampNum(hopper.pct) === 0 && !normName(hopper.resinName)
            ? ""
            : String(clampNum(hopper.pct));
          pctInput.setAttribute("aria-label", `${hopperBadgeLabel(L.name, hi)} percentage`);
          const pctUnit = document.createElement("span");
          pctUnit.textContent = "%";
          pctWrap.append(pctInput, pctUnit);

          const trackControl = document.createElement("div");
          trackControl.className = "splitTrackControl";
          const trackButton = document.createElement("button");
          trackButton.id = `t_${L.name}_${hi}`;
          trackButton.type = "button";
          trackButton.className = "splitTrackButton";
          trackButton.setAttribute("aria-label", `Track ${hopperBadgeLabel(L.name, hi)} in timeline`);

          const clockIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          clockIcon.setAttribute("viewBox", "0 0 24 24");
          clockIcon.setAttribute("aria-hidden", "true");
          const clockFace = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          clockFace.setAttribute("cx", "12");
          clockFace.setAttribute("cy", "12");
          clockFace.setAttribute("r", "8.5");
          const clockHands = document.createElementNS("http://www.w3.org/2000/svg", "path");
          clockHands.setAttribute("d", "M12 7.5v5l3.5 2");
          clockIcon.append(clockFace, clockHands);
          trackButton.appendChild(clockIcon);
          trackControl.appendChild(trackButton);

          // Smart Hoppers indicator: shows when this hopper's weight is
          // currently being computed from geometry + its resin's known
          // density (see refreshSmartHopperState) rather than only
          // discoverable back in Receiver Hopper Weights. Always present in
          // the DOM (unlike the wrench, which only exists when Smart
          // Hoppers is on) - simplest to just keep it hidden by default and
          // let the same central refresh function control visibility.
          const smartBadge = document.createElement("span");
          smartBadge.id = smartBadgeId(L.name, hi);
          smartBadge.className = "splitSmartBadge";
          smartBadge.textContent = "SMART";
          smartBadge.hidden = true;
          smartBadge.title = `${hopperBadgeLabel(L.name, hi)}'s weight is computed from Smart Hopper geometry and its resin's density`;

          const clearButton = document.createElement("button");
          clearButton.type = "button";
          clearButton.className = "splitClearButton";
          clearButton.textContent = "×";
          clearButton.setAttribute("aria-label", `Clear ${hopperBadgeLabel(L.name, hi)}`);
          clearButton.title = `Clear ${hopperBadgeLabel(L.name, hi)}`;
          if(hopperRearrangement?.active){selector.disabled=true;resinInput.disabled=true;pctInput.disabled=true;trackButton.disabled=true;clearButton.disabled=true;}

          // On phone-width Recipe Setup, Smart describes the resin-derived
          // value, so it belongs immediately after the resin name. Desktop
          // keeps the compact control-strip placement above the editor.
          if (!isDesktopLayout()) {
            cellTop.appendChild(smartBadge);
            cellHeader.append(trackControl, clearButton);
          }else{
            cellHeader.append(trackControl, smartBadge, clearButton);
          }
          controls.appendChild(pctWrap);
          editor.append(cellTop, controls);
          // Plain wrapper around the cell's header + editor. It is an
          // ordinary block on every layout except the compact/touch phone
          // grid, where CSS turns it into the two-row "badge + % / resin"
          // grid (Option A) - a <td> cannot take that grid itself without
          // ceasing to be a table cell (see .splitCellInner in styles.css).
          const cellInner = document.createElement("div");
          cellInner.className = "splitCellInner";
          cellInner.append(cellHeader, editor);
          // The compact compare band is the grid's third, implicit row -
          // full width under the resin name - so it lives beside the
          // header and editor rather than inside the header's badge slot.
          if (crossOverlay && crossOverlayCompact) cellInner.append(crossOverlay);
          td.append(cellInner);

          function refreshCellState(){
            // Mirrors the field for the static (touch) cell presentation.
            // Every path that changes a resin - typing, bulk apply, clear
            // cell contents, the per-cell x - already ends here, so this is
            // the only place the two can be kept from drifting apart.
            resinText.textContent = hopper.resinName || "";
            const hasResin = !!normName(hopper.resinName);
            const hasPercentage = clampNum(hopper.pct) > 0;
            const complete = hasResin && hasPercentage;
            const empty = !hasResin && !hasPercentage && !hopper.track;
            const clearable = hasResin || (hi > 0 && hasPercentage) || !!hopper.track;
            td.classList.toggle("has-resin", hasResin);
            td.classList.toggle("has-percentage", hasPercentage);
            td.classList.toggle("tracked", !!hopper.track);
            td.classList.toggle("complete", complete);
            td.classList.toggle("empty", empty);
            clearButton.hidden = !clearable;
            trackButton.classList.toggle("active", !!hopper.track);
            trackButton.setAttribute("aria-pressed", String(!!hopper.track));
            trackButton.title = hopper.track
              ? `Remove ${hopperBadgeLabel(L.name, hi)} from timeline`
              : `Track ${hopperBadgeLabel(L.name, hi)} in timeline`;
          }

          cellRefs.set(key, {
            td,
            selector,
            resinInput,
            pctInput,
            layer: L,
            hopper,
            hi,
            refreshCellState
          });

          selector.addEventListener("change",()=>{
            selector.checked ? selected.add(key) : selected.delete(key);
            updateSelectionUI();
          });
          // Cell-body click toggles selection for bulk apply. Inputs,
          // buttons and labels keep their own behavior, so per-cell typing
          // in desktop Edit view is unaffected - clicking the field types,
          // clicking anywhere else in the cell selects. Desktop reaches this
          // whenever Edit view is on; compact mobile only inside its own
          // separate bulk mode.
          td.addEventListener("click",event=>{
            if(!bulkMode||hopperRearrangement?.active) return;
            if(isOwnCellInteraction(event.target)) return;
            selected.has(key) ? selected.delete(key) : selected.add(key);
            updateSelectionUI();
          });

          resinInput.addEventListener("input",(e)=>{
            beginRecipeEditInput();
            hopper.resinName = normName(e.target.value);
            refreshCellState();
            validateAndCompute({ sync: true });
            saveSession();
          });
          resinInput.addEventListener("change",finishRecipeEditInput);
          resinInput.addEventListener("blur",finishRecipeEditInput);

          // Typing "25" passes through "2". Every keystroke balances from
          // the blends as they stood when the typing began, so what the
          // field passes through never moves a share between the others.
          let typing = null;
          const pctsNow = ()=>L.hoppers.map(h=>clampNum(h.pct));
          pctInput.addEventListener("input",(e)=>{
            const candidate = validation.validatePercentage(
              e.target.value,
              `${hopperBadgeLabel(L.name, hi)} percentage`
            );
            if (!candidate.valid){
              e.target.setCustomValidity(candidate.message);
              e.target.setAttribute("aria-invalid", "true");
              e.target.title = candidate.message;
              return;
            }

            // The difference comes out of (or goes to) the hopper holding
            // the most (validation.balanceHopperBlend).
            if (!typing || String(typing.last) !== String(pctsNow())) typing = { start: pctsNow() };
            const from = L.hoppers.map((h, i)=>({ resinName: h.resinName, pct: typing.start[i] }));
            const balance = validation.balanceHopperBlend(from, hi, candidate.value, {
              label: i => hopperBadgeLabel(L.name, i)
            });
            // Refused, the layer goes back to where typing began: "8" on the
            // way to a refused "80" is not a blend anyone asked for.
            const pcts = balance.valid ? balance.pcts : typing.start;
            const moves = String(pcts) !== String(pctsNow());
            typing.last = pctsNow();
            e.target.setCustomValidity(balance.valid ? "" : balance.message);
            e.target.setAttribute("aria-invalid", String(!balance.valid));
            e.target.title = balance.valid ? "" : balance.message;
            if (!balance.valid && !moves) return;

            beginRecipeEditInput();
            pcts.forEach((pct, i)=>{ L.hoppers[i].pct = pct; });
            recomputeAutoH1(L);
            typing.last = pctsNow();
            repaintLayerBlends(L, hi);
            updateHopperTotals();
            validateAndCompute({ sync: true });
            saveSession();
          });
          pctInput.addEventListener("change",()=>{ typing = null; finishRecipeEditInput(); });
          pctInput.addEventListener("blur",()=>{ typing = null; finishRecipeEditInput(); });

          function toggleTracking(){
            hopper.track = !hopper.track;
            refreshCellState();
            updateTrackingUI();
            validateAndCompute({ sync: true, immediate: true, kind: "tracking" });
            saveSession();
          }
          trackButton.addEventListener("click", event=>{
            // The compact mobile cell itself also toggles tracking. Keep the
            // explicit clock button from bubbling into that broader target.
            event.stopPropagation();
            toggleTracking();
          });
          td.addEventListener("click", event=>{
            // Tracking is Summary view's whole purpose, on every surface,
            // and never applies on Next, whose plan structurally cannot
            // carry tracking (see next-recipe.js).
            if (!trackingView || bulkMode || hopperRearrangement?.active) return;
            // Editing remains precise and unchanged: inputs and action
            // buttons retain their own behavior. In Summary the fields are
            // pointer-events:none and nothing in the cell is typeable, so a
            // click anywhere on it - the resin, the percentage and its "%"
            // label included - lands on the cell itself.
            if (isOwnCellInteraction(event.target)) return;
            toggleTracking();
          });
          clearButton.addEventListener("click",()=>{
            const historyBefore=snapshotRecipeEdit();
            hopper.resinName = "";
            if (hi > 0) hopper.pct = 0;
            hopper.track = false;
            resinInput.value = "";
            if (hi > 0){
              rebalanceLayer(L, [hi]);
              repaintLayerBlends(L);
            }else{
              pctInput.value = String(clampNum(hopper.pct));
            }
            refreshCellState();
            updateHopperTotals();
            validateAndCompute({ sync: true, immediate: true, kind: "recipe-clear" });
            saveSession();
            recordRecipeEdit(historyBefore);
            updateRecipeHistoryControls();
          });
          refreshCellState();
          return td;
      }

      // Assemble in the chosen orientation. Both orientations use the same
      // three builders above, so a cell's DOM, its event handlers and its
      // entry in cellRefs are identical either way - only the axis each
      // header lands on, and the order cells are appended in, differ.
      const tbody = document.createElement("tbody");
      if (layersLeft){
        recipeLayers().forEach((L, li)=>{
          const tr = document.createElement("tr");
          tr.appendChild(buildLayerHeader(L));
          for (let hi=0; hi<HOPPERS_PER_LAYER; hi++) tr.appendChild(buildCell(L, li, hi));
          tbody.appendChild(tr);
        });
        for (let hi=0; hi<HOPPERS_PER_LAYER; hi++) headerRow.appendChild(buildPositionHeader(hi));
      }else{
        recipeLayers().forEach(L=>headerRow.appendChild(buildLayerHeader(L)));
        for (let hi=0; hi<HOPPERS_PER_LAYER; hi++){
          const tr = document.createElement("tr");
          tr.appendChild(buildPositionHeader(hi));
          recipeLayers().forEach((L, li)=>tr.appendChild(buildCell(L, li, hi)));
          tbody.appendChild(tr);
        }
      }
      thead.appendChild(headerRow);
      table.appendChild(thead);
      table.appendChild(tbody);
      frame.appendChild(table);
      scroll.appendChild(frame);
      const mobileLayerLayout = document.createElement("div");
      mobileLayerLayout.className = "splitsMobileLayerLayout";
      mobileLayerLayout.append(scroll);
      if (!compactMobileRecipe) mobileLayerLayout.append(mobileLayerNav);
      area.appendChild(mobileLayerLayout);
      if (compactMobileRecipe){
        // Keep the rearrange / tracking context rows immediately after the
        // matrix, but outside its visual frame. The page's Scan and Load
        // actions no longer live here - they moved up into the tab row (see
        // the headerActions append above).
        const actionTray = document.createElement("div");
        actionTray.className = "mobileRecipeActionTray mobileMatrixActionBar";
        trackingBar.classList.add("mobileTrackContext");
        actionTray.append(mobileRearrangeContext);
        if (trackingView) actionTray.append(trackingBar);
        area.append(actionTray);
        if(hopperRearrangement?.active&&hopperRearrangement.undo?.length&&hopperRearrangement.undoVisibleUntil>Date.now()){
          const toast=document.createElement("div");
          toast.className="mobileRearrangeToast";
          toast.setAttribute("role","status");
          toast.innerHTML=`<span>${hopperRearrangement.lastMoveLabel||"Hopper moved"}</span><button type="button">Undo</button>`;
          toast.querySelector("button").addEventListener("click",undoRearrangement);
          area.appendChild(toast);
          setTimeout(()=>toast.remove(),Math.max(0,hopperRearrangement.undoVisibleUntil-Date.now()));
        }
      }

      // Keep the one available cell action discoverable without adding more
      // button chrome. Next Recipe's Summary is intentionally read-only, so
      // its wording stays accurate while Current offers tracking.
      const interactionHint = document.createElement("p");
      interactionHint.className = "recipeInteractionHint";
      const interactionVerb = isDesktopLayout() ? "CLICK" : "TAP";
      // Rearrange has no bar of its own any more, so its guidance takes over
      // this line for the duration - the one place the grid already explains
      // what a click does.
      const rearranging = reworkedGrid && !!hopperRearrangement?.active;
      const pointerVerb = isDesktopLayout() ? "click" : "tap";
      // The reworked grid does both at once, so it names both rather than
      // whichever mode happens to be on.
      const interactionAction = reworkedGrid
        ? (trackingView ? "select · click its dot to track" : "select")
        : (viewMode === "edit" ? "edit" : (trackingView ? "track" : "view"));
      const interactionCommand = document.createElement("strong");
      interactionCommand.className = "recipeInteractionHintCommand";
      interactionCommand.textContent = interactionVerb;
      const interactionCount = document.createElement("span");
      if (rearranging){
        interactionCommand.textContent = "REARRANGING";
        interactionHint.append(
          interactionCommand,
          document.createTextNode(` Drag, or ${pointerVerb} a hopper then ${pointerVerb} another, to move assignments. Hopper 1 is recalculated after each move.`)
        );
      }else{
        interactionHint.append(
          interactionCommand,
          document.createTextNode(` a hopper to ${interactionAction}`),
          interactionCount
        );
      }
      function updateInteractionHint(){
        // Rearrange's hint is a fixed sentence, not a running count.
        if (rearranging) return;
        if (reworkedGrid){
          const parts = [];
          if (selected.size) parts.push(`${selected.size} selected`);
          if (trackingView) parts.push(`${trackedHopperCount()} tracked`);
          interactionCount.textContent = parts.length ? ` - ${parts.join(" · ")}` : "";
          return;
        }
        const count = viewMode === "edit"
          ? selected.size
          : (trackingView ? trackedHopperCount() : 0);
        interactionCount.textContent = ` - ${count} selected`;
      }
      updateInteractionHint();
      area.append(interactionHint);
      if (crossOverlayCompact && recipeShowCrossResinOverlay) requestAnimationFrame(fitCompactCompareBands);

      function showMobileLayer(layerName){
        activeMobileLayer = layerName;
        lastActiveMobileLayer = layerName;
        // Phones deliberately keep the whole cross-layer grid: stepping
        // between single layers was tried and read as tedious navigation.
        // The room comes from the cells instead - static text, no field
        // chrome, no clock - not from hiding layers.
        table.querySelectorAll("[data-layer-column]").forEach(cell=>{
          cell.classList.toggle("mobile-layer-active", compactMobileRecipe || cell.dataset.layerColumn === activeMobileLayer);
        });
        mobileLayerButtonEls.forEach((btn,name)=>{
          const active = name === activeMobileLayer;
          btn.classList.toggle("active", active);
          btn.setAttribute("aria-pressed", String(active));
        });
      }
      showMobileLayer(activeMobileLayer);

      // Swipe left/right between layers - same showMobileLayer the tab bar
      // already uses, just a second way to reach it. Evaluated once on
      // touchend (total displacement) rather than tracked live on
      // touchmove, so this stays a passive listener and never fights the
      // page's normal vertical scroll. Bounded at the ends (no wrap), and
      // ignored when the gesture starts inside a field so selecting/
      // dragging text in a hopper input isn't mistaken for a swipe.
      let touchStartX = null;
      let touchStartY = null;
      scroll.addEventListener("touchstart", event=>{
        const touch = event.touches[0];
        if (!touch || event.target.closest("input, select, textarea")){ touchStartX = null; return; }
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
      }, { passive: true });
      scroll.addEventListener("touchend", event=>{
        if (touchStartX === null) return;
        const touch = event.changedTouches[0];
        const dx = touch ? touch.clientX - touchStartX : 0;
        const dy = touch ? touch.clientY - touchStartY : 0;
        touchStartX = null;
        if (!touch || Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
        const names = recipeLayers().map(L=>L.name);
        const index = names.indexOf(activeMobileLayer);
        if (index === -1) return;
        const nextIndex = dx < 0 ? index + 1 : index - 1;
        if (nextIndex < 0 || nextIndex >= names.length) return;
        showMobileLayer(names[nextIndex]);
      }, { passive: true });

      const bulkNameInput = toolbar.querySelector("#bulkResinName");
      const bulkPctInput = toolbar.querySelector("#bulkResinPct");
      const applyButton = toolbar.querySelector("#applyBulkSplit");
      const selectionStatus = toolbar.querySelector("#splitSelectionStatus");
      const clearCellsButton = toolbar.querySelector("#clearSelectedCells");
      const copyCellsButton = toolbar.querySelector("#copySelectedCells");
      const pasteCellsButton = toolbar.querySelector("#pasteSelectedCells");
      const resetButton = toolbar.querySelector("#resetAllSplits");
      const clearSelectionButton = toolbar.querySelector("#clearSplitSelection");
      // Tablet/desktop read the whole toolbar as one row now, not just
      // Reset - every label here shortens to fit it without wrapping or
      // overflowing; mobile keeps every label in full since it never
      // joined this merged row.
      function setToolbarActionText(button,text){
        const label=button?.querySelector("span");
        if (label) label.textContent=text;
      }
      setToolbarActionText(resetButton, compactMobileRecipe ? "Reset Recipe" : "Reset");
      setToolbarActionText(clearSelectionButton, compactMobileRecipe ? "Clear selection" : "Clear");
      setToolbarActionText(clearCellsButton, compactMobileRecipe ? "Empty cells" : "Empty");
      const resinNameLabel = toolbar.querySelector('label[for="bulkResinName"] span');
      if (resinNameLabel) resinNameLabel.textContent = compactMobileRecipe ? "Resin name" : "Resin";
      const percentageLabel = toolbar.querySelector('label[for="bulkResinPct"] > span:first-child');
      if (percentageLabel) percentageLabel.textContent = compactMobileRecipe ? "Percentage" : "%";
      const undoButton = toolbar.querySelector("#recipeUndo");
      const redoButton = toolbar.querySelector("#recipeRedo");
      attachResinAutocomplete(bulkNameInput);

      // While rearranging, the recipe edit history is deliberately not
      // touched per move - finishRearrangement records the whole
      // rearrangement as one entry - so the toolbar's Undo would otherwise
      // step back the edit *before* the rearrangement rather than the last
      // move. For the duration it drives the move stack instead, and Redo
      // (which the move stack has no counterpart for) stands down.
      const rearrangingNow = reworkedGrid && !!hopperRearrangement?.active;
      function updateRecipeHistoryControls(){
        if (rearrangingNow){
          if (undoButton) undoButton.disabled = !hopperRearrangement?.undo?.length;
          if (redoButton) redoButton.disabled = true;
          return;
        }
        syncRecipeEditHistoryControls();
      }
      if (rearrangingNow){
        if (undoButton){
          undoButton.setAttribute("aria-label", "Undo last move");
          undoButton.title = "Undo last move";
          undoButton.addEventListener("click", undoRearrangement);
        }
        if (redoButton) redoButton.title = "Redo is unavailable while rearranging";
      }else{
        undoButton?.addEventListener("click",undoRecipeEdit);
        redoButton?.addEventListener("click",redoRecipeEdit);
      }

      function hasBulkValue(){
        return bulkNameInput.value.trim() !== "" || bulkPctInput.value.trim() !== "";
      }

      function updateSelectionUI(message, type=""){
        cellRefs.forEach((ref,key)=>{
          const isSelected = selected.has(key);
          ref.selector.checked = isSelected;
          ref.td.classList.toggle("selected", isSelected);
        });
        columnSelectors.forEach((button, layerName)=>{
          const keys = Array.from({length:HOPPERS_PER_LAYER}, (_,hi)=>`${layerName}:${hi}`);
          const count = keys.filter(key=>selected.has(key)).length;
          button.classList.toggle("selected", count === keys.length);
          button.classList.toggle("partiallySelected", count > 0 && count < keys.length);
          button.setAttribute("aria-pressed", count === keys.length ? "true" : (count ? "mixed" : "false"));
        });
        rowSelectors.forEach((button, hi)=>{
          const keys = recipeLayers().map(L=>`${L.name}:${hi}`);
          const count = keys.filter(key=>selected.has(key)).length;
          button.classList.toggle("selected", count === keys.length);
          button.classList.toggle("partiallySelected", count > 0 && count < keys.length);
          button.setAttribute("aria-pressed", count === keys.length ? "true" : (count ? "mixed" : "false"));
        });
        applyButton.disabled = selected.size === 0 || !hasBulkValue();
        // Label stays a fixed "Apply" regardless of selection count - this
        // row now has a deliberate, fixed-width toolbar layout (Apply is
        // sized to ~70px), and a growing "Apply to N hoppers" label used to
        // push the whole row past its available width. Selection count is
        // still announced via #splitSelectionStatus for anyone who needs it.
        // Emptying is offered only when the selection actually holds
        // something. Selecting six blank hoppers used to light the button up
        // for an action that would do nothing.
        const emptyable = emptyableHopperCount();
        // Rearranging takes every cell field out of service, so the controls
        // that act on cells go with them rather than sitting there live and
        // doing nothing.
        if (clearCellsButton) clearCellsButton.disabled = rearrangingNow || emptyable === 0;
        // Copy needs a selection; Paste also needs something in the buffer.
        // Both stand down while rearranging, like every other cell action.
        if (copyCellsButton) copyCellsButton.disabled = rearrangingNow || selected.size === 0;
        if (pasteCellsButton) pasteCellsButton.disabled = rearrangingNow || selected.size === 0 || !(recipeCellClipboard && recipeCellClipboard.length);
        if (rearrangingNow){
          [bulkNameInput, bulkPctInput, applyButton, resetButton, clearSelectionButton]
            .forEach(control=>{ if (control) control.disabled = true; });
        }
        // Selection is what raises the reworked grid's edit toolbar, so the
        // visibility decision belongs on every selection change rather than
        // only on a mode switch.
        updateRecipeHistoryControls();
        selectionStatus.className = `srOnly tiny splitsSelectionStatus${type ? ` ${type}` : ""}`;
        selectionStatus.textContent = message || (
          selected.size === 0
            ? "No hoppers selected"
            : `${selected.size} hopper${selected.size === 1 ? "" : "s"} selected`
        );
        updateInteractionHint();
      }

      function setBulkMode(enabled){
        bulkMode = !!enabled;
        splitsBulkModeActive = bulkMode;
        // .bulk-editing is the compact mobile grid's own presentation hook
        // (checkbox column, hidden per-cell chrome, dimmed disabled fields).
        // Desktop presentation is driven entirely by data-recipe-view
        // instead, so the two never fight over the same cells.
        area.classList.toggle("bulk-editing", bulkMode && compactMobileRecipe);
        // Always present on the reworked grid. It sits below the matrix, so
        // it costs the grid no movement, and a toolbar that appears and
        // disappears on every selection is harder to aim at than one that is
        // simply always there.
        toolbar.classList.toggle("hide", reworkedGrid ? false : !bulkMode);
        modeButton.textContent = bulkMode ? "Done bulk editing" : "Bulk edit";
        if(compactMobileRecipe){
          modeButton.setAttribute("aria-expanded", String(bulkMode));
          modeBar.hidden=bulkMode||!!hopperRearrangement?.active;
          mobileRearrangeContext.hidden=!hopperRearrangement?.active;
          // Rearranging is reachable straight from Summary on phones (its
          // button lives in the primary row), so tracking's bar has to
          // stand down for the rearrange prompt the same way modeBar does.
          trackingBar.hidden=!trackingView||!!hopperRearrangement?.active;
          updateMobileRearrangePrompt();
        }else{
          modeButton.setAttribute("aria-selected", String(bulkMode));
          modeButton.classList.toggle("active", bulkMode);
        }
        table.querySelectorAll(".splitLayerTitle, .splitRowSelect").forEach(button=>{
          button.tabIndex = bulkMode ? 0 : -1;
          button.setAttribute("aria-disabled", String(!bulkMode));
        });
        cellRefs.forEach(ref=>{
          // Called once unconditionally at the end of every render (see
          // below) to (re)wire newly-created cells to the resolved bulkMode
          // for this render - reading hopperRearrangement fresh here (not
          // just trusting bulkMode) still matters even though the two are
          // mutually exclusive by construction, so a rearrange-disabled
          // input is never accidentally re-enabled.
          const rearranging = !!hopperRearrangement?.active;
          // Pointer devices keep the hybrid: Edit leaves cells typeable
          // alongside multi-select, and only Summary locks them. Touch
          // surfaces never type in a cell at all, so their fields are
          // permanently inert and editing goes through the panel/sheet.
          const readOnly = !cellsTypeable || summaryView || rearranging;
          ref.resinInput.disabled = readOnly;
          ref.pctInput.disabled = readOnly;
          const trackButton = ref.td.querySelector(".splitTrackButton");
          // Tracking is no longer a mode on the reworked grid - the dot is
          // always live alongside editing, so only a running rearrangement
          // stands it down there.
          if (trackButton) trackButton.disabled = reworkedGrid ? rearranging : (bulkMode || rearranging);
        });
        if (!bulkMode) selected.clear();
        updateSelectionUI();
      }
      exitSplitsBulkModeFn = () => setBulkMode(false);

      modeButton.addEventListener("click",()=>{
        const turningOn = !bulkMode;
        if (turningOn && hopperRearrangement?.active){
          hopperRearrangement = null;
          splitsBulkModeActive = true;
          splitsSavedRecipesOpen = false;
          renderSplitsArea();
          validateAndCompute();
          saveSession();
          notifyActiveJobMutation({immediate:true,kind:"rearrange-hoppers"});
          return;
        }
        if (turningOn) setSavedRecipesOpen(false);
        setBulkMode(turningOn);
      });

      mobileRearrangeContext.querySelector(".mobileRearrangeCancel").addEventListener("click",()=>finishRearrangement(true));
      mobileRearrangeContext.querySelector(".mobileRearrangeDone").addEventListener("click",()=>finishRearrangement(false));

      [bulkNameInput, bulkPctInput].forEach(input=>{
        input.addEventListener("input",()=>{
          input.setCustomValidity("");
          input.setAttribute("aria-invalid", "false");
          input.title = "";
          updateSelectionUI();
        });
      });

      toolbar.querySelector("#clearSplitSelection").addEventListener("click",()=>{
        selected.clear();
        updateSelectionUI();
      });
      // How many of the selected hoppers actually hold something. The same
      // condition refreshCellState() uses to decide a cell is clearable, so
      // the buttons and the cells agree on what "empty" means.
      function emptyableHopperCount(){
        let count = 0;
        selected.forEach(key=>{
          const ref = cellRefs.get(key);
          if (!ref) return;
          const hasContent = !!normName(ref.hopper.resinName)
            || (ref.hi > 0 && clampNum(ref.hopper.pct) > 0)
            || !!ref.hopper.track;
          if (hasContent) count += 1;
        });
        return count;
      }

      // Empties the selected hoppers' recipe assignment (and their tracking,
      // matching what the per-cell × used to do). Deliberately does not
      // touch scanned lots - only Reset Recipe, which wipes the whole page,
      // goes that far.
      function emptySelectedCells(){
        const emptyable = emptyableHopperCount();
        if (!emptyable) return;
        // One hopper goes immediately, exactly as the per-cell × did. More
        // than one is worth a question: on a phone this sits one tap away
        // from a full selection, and there is no undo.
        if (emptyable > 1 && !confirm(`Empty ${emptyable} hoppers? Their resin, percentage, and Track setting are cleared.`)) return;
        const historyBefore=snapshotRecipeEdit();
        const touchedLayers = new Map();   // layer -> the hoppers whose blend was written
        selected.forEach(key=>{
          const ref = cellRefs.get(key);
          if (!ref) return;
          ref.hopper.resinName = "";
          ref.hopper.track = false;
          ref.resinInput.value = "";
          if (ref.hi > 0){
            ref.hopper.pct = 0;
            ref.pctInput.value = "";
          }
          if (!touchedLayers.has(ref.layer)) touchedLayers.set(ref.layer, []);
          if (ref.hi > 0) touchedLayers.get(ref.layer).push(ref.hi);
        });
        // Every layer that just lost a blend is brought back to 100 by the
        // hopper holding the most of what is left.
        touchedLayers.forEach((indexes, L)=>{
          rebalanceLayer(L, indexes);
          repaintLayerBlends(L);
        });
        cellRefs.forEach(ref=>ref.refreshCellState());
        updateHopperTotals();
        validateAndCompute({ sync: true, immediate: true, kind: "recipe-clear" });
        saveSession();
        recordRecipeEdit(historyBefore);
        updateSelectionUI("Emptied the selected hoppers.", "ok");
      }
      clearCellsButton?.addEventListener("click", emptySelectedCells);

      // Copy / Paste hoppers: a positional { resinName, pct } buffer over the
      // current selection - the phone replacement for the per-layer copy
      // header button. Select a whole column via its header to copy or paste
      // an entire layer; a partial selection carries just those cells. The
      // buffer (recipeCellClipboard, module scope) is runtime state: not
      // saved, not synced, and it outlives re-renders so Copy on one layer
      // then Paste on another works.
      // Selected keys in layer-then-hopper order, built by walking the grid
      // rather than sorting the Set - keeps the copy/paste mapping stable and
      // keeps renderSplitsArea() free of any array reordering.
      function orderedSelectionKeys(){
        const keys = [];
        recipeLayers().forEach(L=>{
          for (let hi = 0; hi < HOPPERS_PER_LAYER; hi++){
            const key = `${L.name}:${hi}`;
            if (selected.has(key)) keys.push(key);
          }
        });
        return keys;
      }
      function copySelectedHoppers(){
        const keys = orderedSelectionKeys();
        if (!keys.length) return;
        recipeCellClipboard = keys.map(key=>{
          const ref = cellRefs.get(key);
          return {
            resinName: normName(ref ? ref.hopper.resinName : ""),
            pct: ref ? clampNum(ref.hopper.pct) : 0
          };
        });
        updateSelectionUI(`Copied ${recipeCellClipboard.length} hopper${recipeCellClipboard.length === 1 ? "" : "s"}.`, "ok");
      }
      // Positional paste, clamped to the shorter of buffer / selection. Writes
      // resin + blend %, brings each touched layer back to 100, and
      // records one undo step - the same shape as emptySelectedCells and the
      // per-layer copyLayer() it mirrors. No confirm: it is one Undo away,
      // exactly like Empty cells.
      function pasteHoppersIntoSelection(){
        if (!recipeCellClipboard || !recipeCellClipboard.length) return;
        const keys = orderedSelectionKeys();
        if (!keys.length) return;
        const count = Math.min(keys.length, recipeCellClipboard.length);
        const historyBefore = snapshotRecipeEdit();
        const touchedLayers = new Map();   // layer -> the hoppers whose blend was written
        for (let i = 0; i < count; i++){
          const ref = cellRefs.get(keys[i]);
          if (!ref) continue;
          const src = recipeCellClipboard[i];
          ref.hopper.resinName = src.resinName;
          ref.resinInput.value = src.resinName;
          if (ref.hi > 0){
            ref.hopper.pct = src.pct;
            ref.pctInput.value = src.pct ? String(src.pct) : "";
          }
          if (!touchedLayers.has(ref.layer)) touchedLayers.set(ref.layer, []);
          if (ref.hi > 0) touchedLayers.get(ref.layer).push(ref.hi);
        }
        touchedLayers.forEach((indexes, L)=>{
          rebalanceLayer(L, indexes);
          repaintLayerBlends(L);
        });
        cellRefs.forEach(ref=>ref.refreshCellState());
        updateHopperTotals();
        validateAndCompute({ sync: true, immediate: true, kind: "recipe-clear" });
        saveSession();
        recordRecipeEdit(historyBefore);
        updateSelectionUI(`Pasted into ${count} hopper${count === 1 ? "" : "s"}.`, "ok");
      }
      copyCellsButton?.addEventListener("click", copySelectedHoppers);
      pasteCellsButton?.addEventListener("click", pasteHoppersIntoSelection);

      toolbar.querySelector("#resetAllSplits").addEventListener("click",()=>{
        const ok = confirm("Reset every hopper resin, percentage, and Track setting?");
        if (!ok) return;
        const historyBefore=snapshotRecipeEdit();

        recipeLayers().forEach(L=>{
          L.hoppers.forEach(hopper=>{
            hopper.resinName = "";
            hopper.pct = 0;
            hopper.track = false;
            hopper.pumpOff = false;
            delete hopper.pumpOffAt;
          });
        });
        // Wipes every resin assignment on this page, so any scanned lots for
        // it are equally stale - cleared on the same page Reset all just
        // cleared, never the other one.
        if (isNextRecipePage()) state.nextRecipeLots = {}; else state.resinLots = {};
        selected.clear();
        bulkNameInput.value = "";
        bulkPctInput.value = "";
        recordRecipeEdit(historyBefore);
        renderSplitsArea();
        validateAndCompute({ sync: true });
        saveSession();
      });

      applyButton.addEventListener("click",()=>{
        const applyName = bulkNameInput.value.trim() !== "";
        const applyPct = bulkPctInput.value.trim() !== "";
        const resinName = normName(bulkNameInput.value);
        let percentage = null;
        const balanced = [];   // per picked layer: the blends it ends up with

        if (applyPct){
          const result = validation.validatePercentage(bulkPctInput.value, "Bulk percentage");
          bulkPctInput.setCustomValidity(result.valid ? "" : result.message);
          bulkPctInput.setAttribute("aria-invalid", String(!result.valid));
          bulkPctInput.title = result.valid ? "" : result.message;
          if (!result.valid) return;
          percentage = result.value;
        }

        if (applyPct){
          for (const L of recipeLayers()){
            // Hopper 1 takes a percentage when it is picked alone in its
            // layer. Picked with others, it is what they leave.
            const picked = L.hoppers.map((_, hi)=>hi).filter(hi=>selected.has(`${L.name}:${hi}`));
            const indexes = picked.length === 1 ? picked : picked.filter(hi=>hi > 0);
            if (!indexes.length) continue;
            const edits = Object.fromEntries(indexes.map(hi=>[hi, percentage]));
            const result = validation.balanceHopperBlends(L.hoppers, edits, {
              label: i => hopperBadgeLabel(L.name, i)
            });
            if (!result.valid){
              updateSelectionUI(`Cannot apply: Layer ${L.name}. ${result.message}`, "warn");
              return;
            }
            balanced.push({ layer: L, pcts: result.pcts, count: indexes.length });
          }
        }

        const historyBefore=snapshotRecipeEdit();
        let percentageCount = 0;
        selected.forEach(key=>{
          const ref = cellRefs.get(key);
          if (!ref) return;
          if (applyName){
            ref.hopper.resinName = resinName;
            ref.resinInput.value = resinName;
          }
          ref.refreshCellState();
        });

        balanced.forEach(({ layer, pcts, count })=>{
          pcts.forEach((pct, i)=>{ layer.hoppers[i].pct = pct; });
          recomputeAutoH1(layer);
          repaintLayerBlends(layer);
          percentageCount += count;
        });

        cellRefs.forEach(ref=>ref.refreshCellState());

        updateHopperTotals();
        validateAndCompute({ sync: true });
        saveSession();
        recordRecipeEdit(historyBefore);

        const changes = [];
        if (applyName) changes.push(`resin “${resinName}”`);
        if (applyPct) changes.push(`${fmtTrim(percentage,3)}% to ${percentageCount} editable hopper${percentageCount === 1 ? "" : "s"}`);
        updateSelectionUI(`Applied ${changes.join(" and ")}.`, "ok");
      });

      // Compact, always-rendered per-layer feedback ("Total 100%"), never
      // hidden - only its colour changes when Current is off. This is the
      // same 0.0001 tolerance and comparison attentionFacts.recipe already
      // uses; it is not a second validation rule, just a second place the
      // same result is shown. An incomplete Next total is never coloured as
      // a fault - a half-finished plan is expected, not an error, matching
      // the notification bell's own tone for it (see nextRecipeEntries).
      function updateHopperTotals(){
        const planning = isNextRecipePage();
        recipeLayers().forEach(L=>{
          const hopperTotal = sum(L.hoppers.map(h=>clampNum(h.pct)));
          const okay = Math.abs(hopperTotal - 100) <= 0.0001;
          const el = table.querySelector(`#hopperTotal_${L.name}`);
          if (!el) return;
          el.classList.toggle("warn", !okay && !planning);
          el.textContent = `Total ${fmtTrim(hopperTotal, 2)}%`;
        });
      }
      updateHopperTotals();
      updateTrackingUI();
      // Buttons are created blank by buildLayerHeader; this is what gives
      // them their Copy / Paste / Cancel label for the current armed layer.
      syncLayerCopyButtons();

      // Reapply (not force-close) the resolved state to this render's
      // freshly-created elements - both default to closed, but a render
      // triggered by switching panels (see the click handlers above) seeds
      // one of them open via splitsBulkModeActive/splitsSavedRecipesOpen.
      setBulkMode(bulkMode);
      setSavedRecipesOpen(splitsSavedRecipesOpen);
      // The whole hub, not just the recipe list: this panel now owns three
      // things that a rebuild leaves empty or stale - the recipe list, the
      // Weight Profiles section moved into it, and the preview pane. Calling
      // only renderSplitsSavedRecipes left the freshly-built preview host
      // untouched, so it never even resolved its own hidden state.
      renderWorkspaceConfigurations(lineSync?.getState?.());
    }

    function renderDesktopRailTotals(summary){
      const { total, rows } = summary;
      const count = rows.length;
      const metric = $("desktopRailTotalsMetric");
      if (metric) metric.textContent = String(count);
      // The metric badge already carries the material count - this line
      // reports total weight instead so the two readouts say something
      // different rather than the same count twice.
      const status = $("workspaceResinTotalsStatus");
      if (status) status.textContent = total > 0 ? `${fmtLb(total)} lb total` : "No material total";
    }

    function buildProductionEstimateFromWizardAnswers(){
      const lineSpeed = Number(changeoverWizardAnswers.lineSpeed);
      const footagePerRoll = Number(changeoverWizardAnswers.footagePerRoll);
      const numberUp = Number(changeoverWizardAnswers.numberUp);
      const rollsLeft = Number(changeoverWizardAnswers.rollsLeft);
      const currentSetMinutesRemaining = Number(changeoverWizardAnswers.hours) * 60 + Number(changeoverWizardAnswers.minutes);
      const bothWinders = !!changeoverWizardAnswers.bothWinders;
      if (![lineSpeed, footagePerRoll, numberUp, rollsLeft, currentSetMinutesRemaining].every(Number.isFinite)
          || lineSpeed <= 0 || footagePerRoll <= 0 || numberUp < 1 || rollsLeft < 0 || currentSetMinutesRemaining < 0){
        return null;
      }
      const rollsPerSet = numberUp * (bothWinders ? 2 : 1);
      const minutesPerSet = footagePerRoll / lineSpeed;
      const futureSets = Math.ceil(Math.max(0, rollsLeft - rollsPerSet) / rollsPerSet);
      const totalMinutesRemaining = currentSetMinutesRemaining + futureSets * minutesPerSet;
      if (!Number.isFinite(totalMinutesRemaining) || totalMinutesRemaining <= 0) return null;
      return {
        startedAt: Date.now(),
        lineSpeed,
        footagePerRoll,
        numberUp,
        bothWinders,
        rollsLeft,
        currentSetMinutesRemaining,
        rollsPerSet,
        minutesPerSet,
        totalMinutesRemaining
      };
    }

    function clearProductionEstimate({ persist = true } = {}){
      if (productionEstimateTimer){
        clearInterval(productionEstimateTimer);
        productionEstimateTimer = null;
      }
      if (persist){
        try{ localStorage.removeItem(LS_PRODUCTION_ESTIMATE_KEY); }catch(_error){}
      }
    }

    function readProductionEstimate(){
      try{
        const saved = JSON.parse(localStorage.getItem(LS_PRODUCTION_ESTIMATE_KEY) || "null");
        if (!saved || typeof saved !== "object") return null;
        const lineSpeed = Number(saved.lineSpeed);
        const footagePerRoll = Number(saved.footagePerRoll);
        const numberUp = Number(saved.numberUp);
        const rollsLeft = Number(saved.rollsLeft);
        const currentSetMinutesRemaining = Number(saved.currentSetMinutesRemaining);
        const startedAt = Number(saved.startedAt);
        if (![lineSpeed, footagePerRoll, numberUp, rollsLeft, currentSetMinutesRemaining, startedAt].every(Number.isFinite)
            || lineSpeed <= 0 || footagePerRoll <= 0 || numberUp < 1 || rollsLeft < 0 || currentSetMinutesRemaining < 0 || startedAt <= 0){
          clearProductionEstimate();
          return null;
        }
        const bothWinders = !!saved.bothWinders;
        const rollsPerSet = numberUp * (bothWinders ? 2 : 1);
        const minutesPerSet = footagePerRoll / lineSpeed;
        const futureSets = Math.ceil(Math.max(0, rollsLeft - rollsPerSet) / rollsPerSet);
        const totalMinutesRemaining = currentSetMinutesRemaining + futureSets * minutesPerSet;
        if (!Number.isFinite(totalMinutesRemaining) || totalMinutesRemaining <= 0){
          clearProductionEstimate();
          return null;
        }
        return {
          startedAt,
          lineSpeed,
          footagePerRoll,
          numberUp,
          bothWinders,
          rollsLeft,
          currentSetMinutesRemaining,
          rollsPerSet,
          minutesPerSet,
          totalMinutesRemaining
        };
      }catch(_error){
        clearProductionEstimate();
        return null;
      }
    }

    function calculateCurrentProductionEstimate(estimate, now = Date.now()){
      if (!estimate || typeof estimate !== "object") return null;
      const elapsedMinutes = Math.max(0, (now - estimate.startedAt) / 60000);
      const remainingMinutes = Math.max(0, estimate.totalMinutesRemaining - elapsedMinutes);
      if (remainingMinutes <= 0) return null;
      const remainingRolls = Math.max(0, Math.ceil((remainingMinutes / estimate.minutesPerSet) * estimate.rollsPerSet));
      if (remainingRolls <= 0) return null;
      const sets = Math.max(1, Math.ceil(remainingRolls / estimate.rollsPerSet));
      return { sets, remainingRolls, remainingMinutes };
    }

    function persistProductionEstimate(estimate){
      if (!estimate || typeof estimate !== "object") return false;
      const payload = {
        startedAt: Number(estimate.startedAt),
        lineSpeed: Number(estimate.lineSpeed),
        footagePerRoll: Number(estimate.footagePerRoll),
        numberUp: Number(estimate.numberUp),
        bothWinders: !!estimate.bothWinders,
        rollsLeft: Number(estimate.rollsLeft),
        currentSetMinutesRemaining: Number(estimate.currentSetMinutesRemaining)
      };
      if (![payload.startedAt, payload.lineSpeed, payload.footagePerRoll, payload.numberUp, payload.rollsLeft, payload.currentSetMinutesRemaining].every(Number.isFinite)
          || payload.startedAt <= 0 || payload.lineSpeed <= 0 || payload.footagePerRoll <= 0 || payload.numberUp < 1 || payload.rollsLeft < 0 || payload.currentSetMinutesRemaining < 0){
        return false;
      }
      try{
        localStorage.setItem(LS_PRODUCTION_ESTIMATE_KEY, JSON.stringify(payload));
        return true;
      }catch(_error){
        return false;
      }
    }

    function renderProductionEstimate(host = $("resinCalcResults")){
      if (!host || isDesktopLayout()){
        host?.querySelector(".productionEstimate")?.remove();
        if (productionEstimateTimer){
          clearInterval(productionEstimateTimer);
          productionEstimateTimer = null;
        }
        return;
      }

      let estimate = readProductionEstimate();
      if (!estimate){
        host.querySelector(".productionEstimate")?.remove();
        if (productionEstimateTimer){
          clearInterval(productionEstimateTimer);
          productionEstimateTimer = null;
        }
        return;
      }

      const current = calculateCurrentProductionEstimate(estimate, Date.now());
      if (!current){
        clearProductionEstimate();
        host.querySelector(".productionEstimate")?.remove();
        return;
      }

      let row = host.querySelector(".productionEstimate");
      if (!row){
        row = document.createElement("div");
        row.className = "productionEstimate";
        host.appendChild(row);
      }
      row.textContent = `Est. ${current.sets} ${current.sets === 1 ? "set" : "sets"} · ${current.remainingRolls} ${current.remainingRolls === 1 ? "roll" : "rolls"} remaining`;

      if (!productionEstimateTimer){
        productionEstimateTimer = setInterval(()=>renderProductionEstimate(host), 60000);
      }
    }

    function renderProductionEstimateHome(){
      const host = $("workspaceProductionEstimate");
      const desktopHost = $("workspaceProductionEstimateStatus");
      if (isDesktopLayout()){
        host && (host.hidden = true);
        host && (host.textContent = "");
        const estimate = readProductionEstimate();
        const current = calculateCurrentProductionEstimate(estimate, Date.now());
        if (!current){
          if (estimate) clearProductionEstimate();
          if (desktopHost){
            desktopHost.hidden = true;
            desktopHost.textContent = "";
          }
          return;
        }

        if (desktopHost){
          desktopHost.textContent = `Est. ${current.sets} ${current.sets === 1 ? "set" : "sets"} · ${current.remainingRolls} ${current.remainingRolls === 1 ? "roll" : "rolls"} remaining`;
          desktopHost.hidden = false;
        }
        if (!productionEstimateTimer){
          productionEstimateTimer = setInterval(()=>renderProductionEstimateHome(), 60000);
        }
        return;
      }

      if (desktopHost){
        desktopHost.hidden = true;
        desktopHost.textContent = "";
      }
      if (!host || document.body.dataset.mobileWorkspace !== "home"){
        host && (host.hidden = true);
        host && (host.textContent = "");
        if (productionEstimateTimer){
          clearInterval(productionEstimateTimer);
          productionEstimateTimer = null;
        }
        return;
      }

      const estimate = readProductionEstimate();
      if (!estimate){
        host.hidden = true;
        host.textContent = "";
        if (productionEstimateTimer){
          clearInterval(productionEstimateTimer);
          productionEstimateTimer = null;
        }
        return;
      }

      const current = calculateCurrentProductionEstimate(estimate, Date.now());
      if (!current){
        clearProductionEstimate();
        host.hidden = true;
        host.textContent = "";
        return;
      }

      host.textContent = `Est. ${current.sets} ${current.sets === 1 ? "set" : "sets"} · ${current.remainingRolls} ${current.remainingRolls === 1 ? "roll" : "rolls"} remaining`;
      host.hidden = false;

      if (!productionEstimateTimer){
        productionEstimateTimer = setInterval(()=>renderProductionEstimateHome(), 60000);
      }
    }

    function renderResinCalculator(){
      const prod = clampNum(state.prodResinLb);
      const scrap = clampNum(state.scrapResinLb);
      const total = prod + scrap;

      // Keep the inputs themselves in sync with state (session restore, a
      // shared job apply, Reset all) - never touch whichever one the
      // operator currently has focused, so this doesn't fight live typing.
      const prodInput = $("prodResinLb");
      if (prodInput && document.activeElement !== prodInput) prodInput.value = prod ? String(prod) : "";
      const scrapInput = $("scrapResinLb");
      if (scrapInput && document.activeElement !== scrapInput) scrapInput.value = scrap ? String(scrap) : "";

      // The arithmetic itself lives in resin-totals.js (PolynResinTotals) -
      // the same function the Station Operator Handbook's Resin Totals runs,
      // so the two can never disagree. It returns the rows this function
      // used to build inline: bucketed by keyName, first-seen spelling,
      // pounds descending, each with its scanned lot (if any) attached.
      const { rows } = window.PolynResinTotals.compute({
        prodResinLb: state.prodResinLb,
        scrapResinLb: state.scrapResinLb,
        layers: state.layers,
        lots: state.resinLots
      });
      renderDesktopRailTotals({ prod, scrap, total, rows });

      const totalEl = $("resinCalcTotal");
      if (totalEl) totalEl.textContent = fmtLb(total);

      const out = $("resinCalcResults");
      if (!out) return;
      out.innerHTML = "";
      if (total <= 0){
        out.innerHTML = `<div class="muted"></div>`;
        renderProductionEstimateHome();
        return;
      }
      if (rows.length === 0){
        out.innerHTML = `<div class="muted">Add resin names and recipe percentages to see totals here.</div>`;
        renderProductionEstimateHome();
        return;
      }
      out.innerHTML = `<div class="productionSummaryMaterialsIntro"><strong>By material</strong><span>Calculated from the current recipe percentages.</span></div>`;
      rows.forEach(r=>{
        const row = document.createElement("div");
        row.className = "calcRow productionSummaryMaterialRow";
        // Current only - Resin Totals always describes the job
        // actually running, never the plan. Absent entirely (no placeholder
        // element) unless this resin actually has a scanned lot: invisible
        // to anyone who never scanned a heat sheet.
        const lot = r.lot || "";
        row.innerHTML = `
          <div class="calcLeft">
            <div class="calcName mono" data-resin-name></div>
          </div>
          <div class="productionSummaryLotLane${lot ? " hasLot" : ""}">
            ${lot ? `<div class="calcLot mono" data-resin-lot></div>` : `<span class="productionSummaryLotEmpty">No scanned lot</span>`}
          </div>
          <div class="mono calcValue">${fmtLb(r.lbs)} lb</div>
        `;
        row.querySelector("[data-resin-name]").textContent = r.displayName;
        if (lot) row.querySelector("[data-resin-lot]").textContent = lot;
        out.appendChild(row);
      });
      renderProductionEstimateHome();
    }

    document.addEventListener("visibilitychange", ()=>{
      if (document.visibilityState === "visible") renderResinCalculator();
    });
    window.addEventListener("pageshow", ()=>renderResinCalculator());

    function updateLayerMetaDisplays(){
      state.layers.forEach(L=>{
        const pct = clampNum(L.layerPct);

        const pctEl = document.getElementById(`layerPctText_${L.name}`);
        if (pctEl) pctEl.textContent = `${fmtNum(pct,2)}%`;
      });
    }

  
  /* ============================
   * Validation + compute + render
   * ============================ */
  function updateCollapsedSummaries(){
    syncMobileLineRateReadout();
    const hopperWeightValues = state.layers.flatMap(layer=>layer.hoppers.map(hopper=>clampNum(hopper.weight)));
    const configuredWeightCount = hopperWeightValues.filter(weight=>weight > 0).length;
    const hopperWeightsUnset = hopperWeightValues.length > 0 && configuredWeightCount === 0;
    const hopperWeightsComplete = hopperWeightValues.length > 0 && configuredWeightCount === hopperWeightValues.length;
    const setupParts = [];
    if (state.lineRate > 0){
      setupParts.push(`${state.lineRate.toLocaleString([], { maximumFractionDigits: 2 })} lb/hr`);
    }
    const changeoverDate = parseChangeoverDate(state.changeoverTime);
    if (changeoverDate) setupParts.push(`Changeover ${fmtTime(changeoverDate)}`);
    const setupStatus = $("setupSummaryStatus");
    if (setupStatus) setupStatus.textContent = setupParts.length ? setupParts.join(" · ") : "Not set";
    const outputStatus = $("workspaceOutputStatus");
    if (outputStatus){
      outputStatus.textContent = state.lineRate > 0
        ? `${state.lineRate.toLocaleString([], { maximumFractionDigits: 2 })} lb/hr`
        : "Not set";
    }
    const changeoverStatus = $("workspaceChangeoverStatus");
    if (changeoverStatus){
      changeoverStatus.textContent = changeoverDate ? fmtTime(changeoverDate) : "Not set";
    }
    updateChangeoverCountdown();
    const workspaceStatus = $("workspaceSetupStatus");
    if (workspaceStatus){
      const hasOutput = state.lineRate > 0;
      const hasChangeover = !!changeoverDate;
      const setupLabel = !hopperWeightsComplete
        ? "Needs hopper weights"
        : (hasOutput && hasChangeover
          ? "Ready"
          : (hasOutput || hasChangeover ? "In progress" : "Needs setup"));
      workspaceStatus.textContent = setupLabel;
      workspaceStatus.closest(".workspaceNavButton")?.setAttribute(
        "data-status",
        !hopperWeightsComplete
          ? "warn"
          : (hasOutput && hasChangeover ? "ok" : (hasOutput || hasChangeover ? "info" : "neutral"))
      );
      const railMetric = $("desktopRailSetupMetric");
      if (railMetric) railMetric.textContent = hasOutput
        ? state.lineRate.toLocaleString([], { maximumFractionDigits: 2 })
        : "—";
    }

    const splitsStatus = $("splitsSummaryStatus");
    if (splitsStatus){
      const layerTotal = sum(state.layers.map(L=>clampNum(L.layerPct)));
      const badLayers = state.layers
        .map(L=>({ name: L.name, totalPct: sum(L.hoppers.map(h=>clampNum(h.pct))) }))
        .filter(L=>Math.abs(L.totalPct - 100) > 0.0001);
      const layerTotalBad = Math.abs(layerTotal - 100) > 0.0001;
      const errorCount = badLayers.length + (layerTotalBad ? 1 : 0);
      const ready = errorCount === 0 && state.layers.length > 0;
      // Same badLayers the Recipe pill already uses - the attention center
      // reads this result, it does not recompute the rule. The totals travel
      // with the names because the bell is now the only place they are
      // printed; the grid no longer carries an inline copy.
      attentionFacts.recipe.invalidLayers = badLayers;
      splitsStatus.classList.toggle("badge-ok", ready);
      splitsStatus.classList.toggle("badge-warn", !ready);
      splitsStatus.textContent = ready
        ? "Ready ✓"
        : `${errorCount} percentage ${errorCount === 1 ? "error" : "errors"}`;
      const workspaceStatus = $("workspaceSplitsStatus");
      if (workspaceStatus){
        workspaceStatus.textContent = ready ? "Ready" : splitsStatus.textContent;
        workspaceStatus.hidden = false;
        workspaceStatus.closest(".workspaceNavButton")?.setAttribute("data-status", ready ? "ok" : "warn");
      }
      const trackedCount = sum(state.layers.map(L=>L.hoppers.filter(h=>h.track).length));
      const railMetric = $("desktopRailRecipeMetric");
      if (railMetric) railMetric.textContent = String(trackedCount);
    }

    const timelineStatus = $("timelineSummaryStatus");
      if (timelineStatus){
        const trackedCount = sum(state.layers.map(L=>L.hoppers.filter(h=>h.track).length));
        timelineStatus.textContent = `${trackedCount} ${trackedCount === 1 ? "resin" : "resins"} tracked`;
      }
  }

  function validateAndCompute({ sync = false, immediate = false, kind = "edit" } = {}){
      const div = 100;

      attentionFacts.setup.lineRateSet = state.lineRate > 0;

      const layerFracs = state.layers.map(L => clampNum(L.layerPct)/div);
      const layerSum = sum(layerFracs);
      const layerTotalValid = !state.layers.length || Math.abs(layerSum - 1) <= 0.0001;
      attentionFacts.recipe.layerTotalValid = layerTotalValid;
      attentionFacts.recipe.layerTotalPct = layerSum * 100;
      // Planning facts only. They are read here so every existing edit path
      // republishes them, but they stay out of the Recipe pill and readiness:
      // an unfinished plan never makes
      // the running job unready.
      attentionFacts.nextRecipe = readNextRecipeFacts?.()
        || { planned: false, layerTotalPct: 100, layerTotalValid: true, invalidLayers: [] };

      const allWeightsUnset = state.layers.length > 0 && state.layers.every(L=>
        L.hoppers.every(h=>effectiveHopperWeight(h) === 0)
      );
      attentionFacts.setup.hopperWeightsUnset = allWeightsUnset;

      const tracked = [];
      state.layers.forEach(L=>L.hoppers.forEach((h,hi)=>{ if (h.track) tracked.push({L,h,hi}); }));
      attentionFacts.timeline.trackedCount = tracked.length;
      attentionFacts.setup.missingTrackedWeightCount = 0;
      if (tracked.length > 0){
        const missingW = tracked.filter(x=>effectiveHopperWeight(x.h) <= 0).length;
        attentionFacts.setup.missingTrackedWeightCount = allWeightsUnset ? 0 : missingW;
      }

      // Validation notices live in the notification bell. Keep the host clear
      // so mobile no longer duplicates them as a shifting inline panel.
      setStatus("");

      const changeoverDate = parseChangeoverDate(state.changeoverTime);
      const flat = [];

      state.layers.forEach((L)=>{
        const layerRate = state.lineRate * (clampNum(L.layerPct)/div);
        const offsetMin = 0;

        L.hoppers.forEach((h, hi)=>{
          if (!h.track) return;

          const hopperRate = layerRate * (clampNum(h.pct)/div);
          const weight = effectiveHopperWeight(h);

          let minutesToEmpty = null;
          let totalMinutes = null;
          let startByDate = null;

          let timeText="—", startByText="—", totalRundownText="—", isLate=false;

          if (hopperRate > 0 && weight > 0){
            minutesToEmpty = (weight / hopperRate) * 60;
            totalMinutes = minutesToEmpty + offsetMin;

            timeText = hoursToHHMM(minutesToEmpty/60);
            totalRundownText = minutesToHHMM(totalMinutes);

            if (changeoverDate){
              startByDate = new Date(changeoverDate.getTime() - totalMinutes*60*1000);
              const startStatus = formatTimelineStart(startByDate, changeoverDate, new Date(), state.timeFormat);
              startByText = startStatus.text;
              isLate = startStatus.late;
            }
          } else if (hopperRate <= 0 && clampNum(h.pct) > 0){
            timeText = "Not feeding";
            startByText = "Not feeding";
          } else {
            timeText = "Missing data";
          }

          flat.push({
            layer: L.name,
            // Enhanced tracking matches the plan by physical position, not by
            // label - hopper naming mode changes the label but not the slot.
            hopperIndex: hi,
            hopperLabel: hopperBadgeLabel(L.name, hi),
                    resinName: normName(h.resinName),
            weight,
            rate: hopperRate,
            timeText,
            startByText,
            isLate,
            totalRundownText,
            minutesToEmpty,
            totalMinutes,
            startByDate,
            offsetMin,
            pumpOff: !!h.pumpOff,
            ...(h.pumpOff && Number(h.pumpOffAt) > 0 ? { pumpOffAt: Number(h.pumpOffAt) } : {}),
            _ref: { h }
          });
        });
      });

      // Prune hookup labels whose recipe position changed or vanished before
      // anything reads them. Local persistence rides the saveSession() below;
      // a stale-only change syncs on the next real mutation.
      reconcileHookupSources();
      renderResultsFlat(flat, changeoverDate);
      renderTimelineHookups();
      schedulePumpOffAlerts(flat, changeoverDate);
      syncNativeTimelineAlarms(flat, changeoverDate);
      updateFooterNext(flat, changeoverDate);
      renderResinCalculator();
      updateCollapsedSummaries();
      publishAttention();
      refreshSmartHopperState();
      lastTimelineFlat = flat;
      lastTimelineChangeoverDate = changeoverDate;
      saveSession();
      if (sync) notifyActiveJobMutation({ immediate, kind });
    }

    // The Timeline clock ticker's only job: make startByText/isLate (and the
    // footer's "in X min"/"pump-off due" wording) advance with real wall-
    // clock time between data changes, without doing anything else
    // validateAndCompute does. Deliberately reuses renderResultsFlat/
    // updateFooterNext - the exact same render path a real data change
    // already goes through - rather than a second presentation path, and
    // deliberately does NOT call saveSession, schedulePumpOffAlerts,
    // syncNativeTimelineAlarms, or notifyActiveJobMutation: the underlying
    // schedule hasn't changed, only how "now" compares to it, so nothing
    // needs rewriting, persisting, or re-broadcasting on a tick.
    function refreshTimelinePresentation(){
      if (!lastTimelineFlat) return;
      const now = new Date();
      const refreshed = lastTimelineFlat.map(item=>{
        if (!item.startByDate) return item;
        const startStatus = formatTimelineStart(item.startByDate, lastTimelineChangeoverDate, now, state.timeFormat);
        return { ...item, startByText: startStatus.text, isLate: startStatus.late };
      });
      renderResultsFlat(refreshed, lastTimelineChangeoverDate);
      updateFooterNext(refreshed, lastTimelineChangeoverDate);
    }

    // Started once at app init (see setup below) - guarded so re-entering/
    // leaving Timeline repeatedly can never stack up duplicate intervals.
    // A plain setInterval is deliberately not cleared while backgrounded:
    // Android/browsers already throttle or fully suspend timers on a
    // stopped Activity/hidden tab on their own, and the appStateChange/
    // visibilitychange listeners below force one immediate, correct
    // refresh the moment the app is actually visible again - the interval
    // resuming on its own cadence after that is enough, nothing needs
    // manual pause/resume bookkeeping.
    function startTimelineTicker(){
      if (timelineTickerStarted) return;
      timelineTickerStarted = true;
      setInterval(refreshTimelinePresentation, 20000);
    }

    /* Enhanced tracking: what the planned Next Recipe puts in each physical
     * hopper position, as a Map of "layer:index" -> resin name ("" when the
     * plan leaves the position empty). Null whenever the plan cannot be shown
     * against the current line at all, which is the single gate the Timeline
     * checks.
     *
     * Three conditions have to hold, and each rules out a genuinely different
     * kind of wrong answer:
     *
     *   isPromotable  - the plan passes full recipe validation (layers total
     *                   100%, hoppers total 100%, no errors). A half-entered
     *                   plan would otherwise show an operator an incoming
     *                   resin for a changeover that cannot actually be run.
     *   line_type     - a plan built for a different line has different layer
     *                   names, so its positions do not mean the same thing.
     *                   Without this the lookups would silently miss, or
     *                   worse, land on a same-named layer of another line.
     *   layer names   - the plan's own layer set must still exist on this
     *                   line, so a renamed/re-derived layer cannot map a
     *                   resin onto the wrong row.
     */
    /* The plan as it stands right now.
     *
     * Reads the working copy whenever one exists rather than state.nextRecipe,
     * for the same reason readNextRecipeFacts does: the durable payload is
     * only rebuilt by commitNextRecipeWorking() inside snapshotPayload(),
     * which runs during saveSession() - and saveSession() runs *after*
     * renderResultsFlat() in validateAndCompute. Reading the stored payload
     * therefore leaves the Timeline showing the plan as it was one edit ago,
     * which is worse than showing nothing: it is confidently wrong.
     *
     * ensureNextRecipeWorking() rebuilds the working copy against the current
     * line's layer names, so it is always at least as fresh as the payload and
     * never describes a different line. */
    function plannedRecipePayload(){
      const payload = nextRecipeWorking
        ? window.PolynNextRecipe?.fromCurrent({
          lineType: state.lineType,
          hopperNamingLine9: state.hopperNamingLine9,
          layers: nextRecipeWorking
        })
        : state.nextRecipe;
      return window.PolynNextRecipe?.normalize(payload) || null;
    }

    function nextResinByPosition(){
      if (!state.timelineNextResin) return null;
      const plan = plannedRecipePayload();
      if (!plan) return null;
      if (!window.PolynNextRecipe?.isPromotable(plan)) return null;
      if (Number(plan.line_type) !== Number(state.lineType)) return null;
      const liveLayers = new Set(state.layers.map(layer=>layer.name));
      if (!plan.layers.every(layer=>liveLayers.has(layer.name))) return null;

      const byPosition = new Map();
      plan.layers.forEach(layer=>{
        layer.hoppers.forEach((hopper, index)=>{
          byPosition.set(`${layer.name}:${index}`, normName(hopper.resin_name || ""));
        });
      });
      return byPosition;
    }

    /* Why enhanced tracking has nothing to show, in the operator's terms.
     *
     * The toggle stays operable in every one of these states rather than
     * being disabled: switching it on before the plan is finished is a
     * reasonable thing to do, and it then lights up on its own the moment the
     * plan validates. What is not reasonable is a switch that is on and shows
     * nothing with no explanation, which is what this exists to prevent. */
    function enhancedTrackingUnavailableReason(){
      // Same source as the badges themselves, so the reason and what is drawn
      // can never disagree.
      const plan = plannedRecipePayload();
      if (!plan || !window.PolynNextRecipe?.isMeaningful(plan)){
        return "No Next Recipe is planned yet.";
      }
      if (Number(plan.line_type) !== Number(state.lineType)){
        return "The planned Next Recipe is for a different line type.";
      }
      if (!window.PolynNextRecipe?.isPromotable(plan)){
        return "The planned Next Recipe isn't complete yet — its percentages need to total 100%.";
      }
      return null;
    }

    function syncEnhancedTrackingAvailability(){
      const group = $("timelineNextResinChoice");
      const reason = enhancedTrackingUnavailableReason();
      if (group){
        group.classList.toggle("timelineChoiceUnavailable", !!reason);
        const showBtn = group.querySelector('[data-timeline-next-resin="show"]');
        if (showBtn){
          showBtn.title = reason || "Show each tracked hopper's incoming resin from the Next Recipe";
        }
      }
      const note = $("timelineNextResinNote");
      if (note){
        // Only worth saying out loud when the operator has actually asked for
        // it and is getting nothing back.
        const explain = state.timelineNextResin && reason;
        note.textContent = explain ? reason : "";
        note.hidden = !explain;
      }
    }

    /* ============================
     * Timeline / Hookups views
     * ============================
     * Two views of the one Timeline panel. #timelinePane (the schedule) and
     * #timelineHookupsArea are swapped in place - no stacked panel. The tab
     * is not persisted: the Timeline always opens on the schedule.
     */
    let activeTimelineView = "timeline"; // "timeline" | "hookups"

    function hookTimelineViewTabs(){
      document.querySelectorAll(".timelineViewTab").forEach(tab=>{
        if (tab._wired) return;
        tab._wired = true;
        tab.addEventListener("click",()=>setTimelineView(tab.dataset.timelineView));
      });
      setTimelineView(activeTimelineView);
    }

    function setTimelineView(view){
      activeTimelineView = view === "hookups" ? "hookups" : "timeline";
      const pane = $("timelinePane");
      const hookups = $("timelineHookupsArea");
      if (pane) pane.hidden = activeTimelineView !== "timeline";
      if (hookups) hookups.hidden = activeTimelineView !== "hookups";
      document.querySelectorAll(".timelineViewTab").forEach(tab=>{
        const on = tab.dataset.timelineView === activeTimelineView;
        tab.classList.toggle("active", on);
        tab.setAttribute("aria-selected", String(on));
      });
      if (activeTimelineView === "hookups") renderTimelineHookups({ force: true });
    }

    function hookTimelineDisplaySheet(){
      const toggle = $("timelineDisplayToggle");
      const sheet = $("timelineDisplaySheet");
      if (!toggle || toggle._wired) return;
      toggle._wired = true;

      // Desktop: anchor the popover under the gear and keep it in the
      // viewport. The gear lives in scrolling panel content (not the fixed
      // status bar the notification centre anchors to), so it needs a live
      // position. closeFooterSheets clears these inline styles on dismiss.
      const place = ()=>{
        if (!sheet || !sheet.open || sheet.dataset.presentation !== "popover") return;
        const anchor = toggle.getBoundingClientRect();
        const box = sheet.getBoundingClientRect();
        const margin = 12;
        const left = Math.max(margin, Math.min(anchor.right - box.width, window.innerWidth - box.width - margin));
        const below = anchor.bottom + 6;
        const top = below + box.height <= window.innerHeight - margin
          ? below
          : Math.max(margin, anchor.top - box.height - 6);
        sheet.style.left = `${Math.round(left)}px`;
        sheet.style.top = `${Math.round(top)}px`;
        sheet.style.right = "auto";
        sheet.style.bottom = "auto";
      };
      toggle.addEventListener("click",(event)=>{
        event.stopPropagation();
        const wasOpen = sheet?.open && sheet.dataset.presentation === "popover";
        setFooterSheetOpen("timelineDisplay", true, event.currentTarget);
        if (!wasOpen){
          // The dialog is only laid out after show(); position once it has a
          // measurable box, then again next frame in case focus shifted scroll.
          requestAnimationFrame(place);
          requestAnimationFrame(()=>requestAnimationFrame(place));
          setTimeout(place, 0);
        }
      });
      window.addEventListener("resize", place);
      window.addEventListener("scroll", place, true);
    }

    // The active positions of the Current and Next recipes, in the shape
    // hookup-sources.js works with. Next is read from the planned recipe as it
    // stands (not gated on promotability - the operator is still entering it).
    function hookupRecipePositions(){
      const H = window.PolynHookupSources;
      if (!H) return { current: [], next: [] };
      const plan = plannedRecipePayload();
      return {
        current: H.positionsFromLayers(state.layers),
        next: plan ? H.positionsFromLayers(plan.layers) : []
      };
    }

    // Prune stale hookup labels against the recipes as they stand. Called from
    // validateAndCompute, so a changed/cleared recipe position drops its label
    // on the next recompute. Persists locally; a sync rides the triggering
    // mutation when there is one.
    function reconcileHookupSources(){
      const H = window.PolynHookupSources;
      if (!H) return false;
      const { store, changed } = H.reconcile(state.hookupSources, hookupRecipePositions());
      state.hookupSources = store;
      return changed;
    }

    function renderResultsFlat(flat, changeoverDate){
      syncEnhancedTrackingAvailability();
      const area = $("resultsArea");
      if (!area) return;
      area.innerHTML = "";

      const viewFlat = state.showPumpOffTracked ? flat : flat.filter(x=>!x.pumpOff);
      const nextResins = nextResinByPosition();
      const sourceMode = effectiveSourceLabelMode();
      const HS = window.PolynHookupSources;
      const currentSources = state.hookupSources?.current || {};
      const nextSources = state.hookupSources?.next || {};

      if (viewFlat.length === 0){
        area.innerHTML = `<div class="muted">No visible tracked hoppers. (Pump-off hoppers are hidden.) Toggle “Show pump-off hoppers” to view them.</div>`;
        return;
      }

      // Sort key is the true upcoming instant, never the displayed text or
      // insertion order: when a changeover deadline exists it is the absolute
      // start-by Date (startByDate.getTime(), so a next-day rollover is already
      // baked into the timestamp); otherwise it is the numeric minutesToEmpty
      // duration. Because start-by = deadline - runtime, a hopper with a longer
      // "Empty in" can sit above a shorter one - it has to be started sooner -
      // which is correct even though the runtime column then looks unsorted.
      // Rows that cannot calculate a time (missing weight, not feeding) carry a
      // null startByDate / minutesToEmpty, fall to the end via the Infinity
      // fallback, then order stably by layer and hopper label.
      viewFlat.sort((a,b)=>{
        if (changeoverDate){
          const ta = a.startByDate ? a.startByDate.getTime() : Infinity;
          const tb = b.startByDate ? b.startByDate.getTime() : Infinity;
          if (ta !== tb) return ta - tb;
        } else {
          const ta = (typeof a.minutesToEmpty === "number" && isFinite(a.minutesToEmpty)) ? a.minutesToEmpty : Infinity;
          const tb = (typeof b.minutesToEmpty === "number" && isFinite(b.minutesToEmpty)) ? b.minutesToEmpty : Infinity;
          if (ta !== tb) return ta - tb;
        }
        if (a.layer !== b.layer) return a.layer.localeCompare(b.layer);
        return a.hopperLabel.localeCompare(b.hopperLabel);
      });

      // A tracked hopper whose feed rate is known but whose weight is not
      // cannot produce a rundown time. Several of those at once should read as
      // one incomplete-setup note, not a stack of competing warnings, so they
      // are pulled out of the ribbon into a single compact "NEEDS WEIGHT"
      // group rendered after every calculable row (see renderNeedsWeightGroup).
      // Pump-off hoppers are excluded (their rundown is moot); a hopper missing
      // both rate and weight stays on the ribbon's existing "Awaiting data"
      // wording, which is not specifically a weight problem. The sort above
      // already put these last, so the split preserves their stable order.
      const isMissingWeight = h => !h.pumpOff && h.rate > 0 && !(h.weight > 0);
      const needsWeightFlat = viewFlat.filter(isMissingWeight);
      const timedFlat = viewFlat.filter(h => !isMissingWeight(h));

      timedFlat.forEach((h)=>{
        const hasRate = h.rate > 0 && h.weight > 0;
        const notFeeding = h.rate <= 0 && h.weight > 0;
        const weightDetail = h.weight > 0
          ? `<span class="mono resultWeight">${fmtNum(h.weight,1)} lb</span>`
          : `<span class="resultStatusChip badge-warn">Missing weight</span>`;
        const splitWarn = (h.rate <= 0 && h.weight > 0) ? `<span class="resultStatusChip badge-warn">Split?</span>` : "";
        const runSummary = hasRate
          ? `<span>Empty in ${h.timeText} · <span class="mono">${fmtNum(h.rate,1)} lb/hr</span> · ${weightDetail}</span>`
          : `<span class="resultNotFeeding">${notFeeding ? "Not feeding" : "Awaiting data"} · ${weightDetail}</span>`;
        const hasStart = !!(changeoverDate && h.startByDate);
        const timingLabel = hasStart ? "Start" : "Start unavailable";
        // The chronological ribbon has a deliberately narrow time column.
        // Late/day-relative wording is already communicated by the red node
        // and time color, so keep only the clock portion here and retain the
        // complete wording in the tooltip.
        const timingValue = hasStart ? h.startByText.split(" · ", 1)[0] : "Unavailable";
        const timingTitle = hasStart ? `${timingLabel}: ${h.startByText}` : timingLabel;
        // Keep the clock prominent without making a 12-hour suffix consume
        // the phone's narrow schedule column. CSS places the suffix beneath
        // the clock on phones and beside it on tablets. The 24-hour format
        // simply has no suffix node to display.
        const timingParts = hasStart ? /^(\d{1,2}:\d{2})(?:\s+([AP]M))?$/.exec(timingValue) : null;
        const timingClock = timingParts?.[1] || timingValue;
        const timingPeriod = timingParts?.[2] || "";

        const row = document.createElement("div");
        row.className = "resultRow" + (h.pumpOff ? " done" : "") + (h.isLate && !h.pumpOff ? " late" : "");
        row.innerHTML = `
          <div class="resultSchedule" title="${timingTitle}">
            <span class="mono resultTimingValue${hasStart ? "" : " resultTimingUnavailable"}">
              <span class="resultTimingClock" data-timing-clock></span>
              <span class="resultTimingPeriod" data-timing-period></span>
            </span>
          </div>

          <div class="resultRibbonMain">
            <div class="resultIdentity">
              <span class="mono resultHopper">${h.hopperLabel}</span>
              <span data-resin-chip></span>
              <span data-source-chip></span>
              <span data-next-resin></span>
              ${splitWarn}
            </div>
            <div class="resultRun">${runSummary}</div>
          </div>

          <button type="button" class="pumpToggle" data-pump-toggle aria-pressed="${h.pumpOff ? "true" : "false"}" aria-label="${h.pumpOff ? "Pump off" : "Pump running"}" title="${h.pumpOff ? "Pump off" : "Pump running"}"><span aria-hidden="true">${h.pumpOff ? "O" : "I"}</span></button>
        `;

        // Use textContent even though these values originate in the local
        // formatter: keeping generated timing text out of HTML interpolation
        // preserves the same safe rendering boundary as resin names below.
        row.querySelector("[data-timing-clock]").textContent = timingClock;
        const timingPeriodNode = row.querySelector("[data-timing-period]");
        timingPeriodNode.textContent = timingPeriod;
        timingPeriodNode.hidden = !timingPeriod;

        const resinChip = row.querySelector("[data-resin-chip]");
        resinChip.className = h.resinName ? "mono resultResin" : "resultStatusChip badge-warn";
        resinChip.textContent = h.resinName || "No resin";

        // Hookup source label for the current resin: a very small quiet pill
        // right after its resin. Omitted entirely when nothing is entered - no
        // placeholder. Resin-guarded, so a changed resin never shows a stale
        // label. Built with textContent (operator-supplied text).
        const posKey = `${h.layer}:${h.hopperIndex}`;
        const sourceChip = row.querySelector("[data-source-chip]");
        const currentSource = (sourceMode !== "hide" && h.resinName && HS)
          ? HS.sourceForPosition(currentSources, posKey, h.resinName)
          : "";
        if (currentSource){
          sourceChip.className = "resultSourceBadge";
          sourceChip.textContent = currentSource;
          // Concatenated, not interpolated: resin names are never placed in a
          // template literal anywhere they touch the DOM (see security.test.js).
          sourceChip.title = "Hookup source for " + h.resinName + ": " + currentSource;
        }

        // Only positions the plan actually changes are marked. An unchanged
        // hopper is left alone on purpose: the rows carrying an arrow are
        // then exactly the rows the changeover needs work on, which is the
        // question this answers.
        const nextChip = row.querySelector("[data-next-resin]");
        const incoming = nextResins?.get(`${h.layer}:${h.hopperIndex}`);
        if (incoming !== undefined && incoming !== h.resinName){
          nextChip.className = "resultNextResin" + (incoming ? "" : " resultNextResinEmpty");
          // Built as nodes rather than markup. A resin name is operator- and
          // catalog-supplied and arrives over RT Sync and from scans, so it is
          // never interpolated into HTML - same rule the current-resin chip
          // above follows with .textContent (see security.test.js).
          const arrow = document.createElement("span");
          arrow.setAttribute("aria-hidden", "true");
          arrow.textContent = "\u2192";
          const name = document.createElement("span");
          name.className = incoming ? "mono" : "";
          name.textContent = incoming || "Empty";
          nextChip.replaceChildren(arrow, name);
          // A hookup source for the incoming resin rides just after it, only
          // when Source labels is set to "Current + Next" (sourceMode already
          // degrades to "current" whenever the Next resin is hidden).
          const nextSource = (sourceMode === "current-next" && incoming && HS)
            ? HS.sourceForPosition(nextSources, `${h.layer}:${h.hopperIndex}`, incoming)
            : "";
          if (nextSource){
            const nextBadge = document.createElement("span");
            nextBadge.className = "resultSourceBadge";
            nextBadge.textContent = nextSource;
            nextChip.append(nextBadge);
          }
          // The arrow is decorative, so the accessible name says what the pair
          // means instead of leaving a screen reader to announce a glyph.
          const label = incoming
            ? `Next Recipe: ${h.hopperLabel} changes to `
            : `Next Recipe: ${h.hopperLabel} is emptied`;
          const spoken = incoming ? label + incoming : label;
          nextChip.title = nextSource ? `${spoken} (hookup ${nextSource})` : spoken;
          nextChip.setAttribute("aria-label", nextChip.title);
        }

        // Same underlying state and side effects as the checkbox this replaced -
        // flip the live hopper's pumpOff, persist, recompute (which re-renders
        // this row with the new I/O state and syncs).
        row.querySelector("[data-pump-toggle]").addEventListener("click",()=>{
          if (h._ref.h.pumpOff) delete h._ref.h.pumpOffAt; else h._ref.h.pumpOffAt = Date.now();
          h._ref.h.pumpOff = !h._ref.h.pumpOff;
          saveSession();
          validateAndCompute({ sync: true, immediate: true, kind: "pump-off" });
        });

        area.appendChild(row);
      });

      renderNeedsWeightGroup(area, needsWeightFlat, nextResins);
    }

    // The compact "NEEDS WEIGHT · N" section that trails the calculable rows.
    // Missing weight is incomplete configuration, not an error, so the accent
    // colour is spent only on the group label and its marker dot; the hopper
    // rows themselves stay in normal Timeline text so timed rows keep the
    // visual weight. No repeated "Weight needed to calculate rundown" line -
    // the heading already says it and each row is itself the correction route:
    // the identity button opens the existing Receiver Hopper Weights editor for
    // that hopper (openHopperWeightEditor - the same navigation the attention
    // centre's "open-weights" action uses, no second weight-entry surface).
    // When a weight is entered the hopper stops matching isMissingWeight on the
    // next validateAndCompute() render and rejoins the timed list in order.
    function renderNeedsWeightGroup(area, needsWeightFlat, nextResins){
      if (!needsWeightFlat.length) return;

      const group = document.createElement("div");
      group.className = "resultNeedsWeightGroup";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", `Needs weight: ${needsWeightFlat.length} tracked ${needsWeightFlat.length === 1 ? "hopper" : "hoppers"}`);

      const heading = document.createElement("div");
      heading.className = "resultNeedsWeightHeading";
      const headingLabel = document.createElement("span");
      headingLabel.textContent = "NEEDS WEIGHT";
      const headingCount = document.createElement("span");
      headingCount.className = "resultNeedsWeightCount";
      headingCount.textContent = `· ${needsWeightFlat.length}`;
      heading.append(headingLabel, headingCount);
      group.append(heading);

      needsWeightFlat.forEach((h)=>{
        const row = document.createElement("div");
        row.className = "resultRow needsWeight";
        row.innerHTML = `
          <div class="resultSchedule">
            <span class="mono resultTimingValue resultTimingUnavailable">—</span>
          </div>
          <button type="button" class="resultNeedsWeightRow" data-weight-fix>
            <span class="mono resultHopper">${h.hopperLabel}</span>
            <span data-resin-chip></span>
            <span data-next-resin></span>
          </button>
          <button type="button" class="pumpToggle" data-pump-toggle aria-pressed="${h.pumpOff ? "true" : "false"}" aria-label="${h.pumpOff ? "Pump off" : "Pump running"}" title="${h.pumpOff ? "Pump off" : "Pump running"}"><span aria-hidden="true">${h.pumpOff ? "O" : "I"}</span></button>
        `;

        const resinChip = row.querySelector("[data-resin-chip]");
        resinChip.className = h.resinName ? "mono resultResin" : "resultStatusChip badge-warn";
        resinChip.textContent = h.resinName || "No resin";

        // Current -> next resin, on the same "only when the plan changes this
        // position" rule the ribbon rows use. Built as nodes, never
        // interpolated - resin names arrive over RT Sync and from scans
        // (see security.test.js).
        const nextChip = row.querySelector("[data-next-resin]");
        const incoming = nextResins?.get(`${h.layer}:${h.hopperIndex}`);
        if (incoming !== undefined && incoming !== h.resinName){
          nextChip.className = "resultNextResin" + (incoming ? "" : " resultNextResinEmpty");
          const arrow = document.createElement("span");
          arrow.setAttribute("aria-hidden", "true");
          arrow.textContent = "→";
          const name = document.createElement("span");
          name.className = incoming ? "mono" : "";
          name.textContent = incoming || "Empty";
          nextChip.replaceChildren(arrow, name);
        }

        const fixBtn = row.querySelector("[data-weight-fix]");
        fixBtn.setAttribute("aria-label", `Add weight for hopper ${h.hopperLabel}`);
        fixBtn.addEventListener("click",()=>openHopperWeightEditor(h.layer, h.hopperIndex));

        row.querySelector("[data-pump-toggle]").addEventListener("click",()=>{
          if (h._ref.h.pumpOff) delete h._ref.h.pumpOffAt; else h._ref.h.pumpOffAt = Date.now();
          h._ref.h.pumpOff = !h._ref.h.pumpOff;
          saveSession();
          validateAndCompute({ sync: true, immediate: true, kind: "pump-off" });
        });

        group.append(row);
      });

      area.appendChild(group);
    }

    /* The Hookups view: derived entirely from the Current and Next recipes,
     * grouped by visible resin code, with one compact source-label input per
     * group. No add/remove - the rows are the recipe. Saved automatically. */
    function renderTimelineHookups({ force = false } = {}){
      const area = $("timelineHookupsArea");
      const H = window.PolynHookupSources;
      if (!area || !H) return;
      // Never rebuild the inputs out from under an operator mid-type. The
      // input handler keeps state fresh; a full rebuild follows on change.
      if (!force && area.contains(document.activeElement)) return;

      const positions = hookupRecipePositions();
      const groups = {
        current: H.groupByResin(positions.current, state.hookupSources?.current || {}),
        next: H.groupByResin(positions.next, state.hookupSources?.next || {})
      };

      const board = document.createElement("div");
      board.className = "timelineHookupsBoard";

      [["current", "CURRENT"], ["next", "NEXT"]].forEach(([recipeKey, heading])=>{
        const column = document.createElement("section");
        column.className = "timelineHookupsColumn";

        const title = document.createElement("h4");
        title.className = "timelineHookupsColumnTitle";
        title.textContent = heading;
        column.append(title);

        const rows = groups[recipeKey];
        if (rows.length === 0){
          const empty = document.createElement("p");
          empty.className = "muted timelineHookupsEmpty";
          empty.textContent = recipeKey === "next"
            ? "No Next Recipe planned."
            : "No resins in the Current Recipe yet.";
          column.append(empty);
        } else {
          rows.forEach(group=>{
            const row = document.createElement("div");
            row.className = "timelineHookupsRow";

            const code = document.createElement("span");
            code.className = "mono timelineHookupsResin";
            code.textContent = group.resin;

            const input = document.createElement("input");
            input.type = "text";
            input.className = "timelineHookupsInput";
            input.value = group.value;
            input.size = 6;
            input.maxLength = H.MAX_SOURCE_LENGTH;
            input.autocomplete = "off";
            input.spellcheck = false;
            input.setAttribute("autocapitalize", "characters");
            input.setAttribute("inputmode", "text");
            // Resin code concatenated, not interpolated (see security.test.js).
            input.setAttribute("aria-label", "Hookup source for " + group.resin + (recipeKey === "next" ? " in the Next Recipe" : ""));
            if (group.mixed){
              const distinct = [...new Set(group.sources.filter(Boolean))];
              input.placeholder = "Mixed";
              input.classList.add("timelineHookupsInputMixed");
              input.title = "Sources differ or are missing across matching hoppers" + (distinct.length ? " (entered: " + distinct.join(", ") + ")" : "") + ". Typing here sets all " + group.keys.length + " hoppers.";
            }

            const persist = ()=>{
              state.hookupSources = H.applyGroup(
                state.hookupSources, recipeKey, group.keys, group.resin, H.normalizeSource(input.value)
              );
              saveSession();
            };
            // Per keystroke: persist locally and refresh the Timeline row
            // badges directly (no recompute, no sync churn).
            input.addEventListener("input", ()=>{
              persist();
              if (lastTimelineFlat) renderResultsFlat(lastTimelineFlat, lastTimelineChangeoverDate);
            });
            // On commit: one debounced RT Sync mutation, then normalize the
            // grouped display (mixed collapses once every hopper agrees).
            input.addEventListener("change", ()=>{
              persist();
              validateAndCompute({ sync: true, kind: "hookup-edit" });
              renderTimelineHookups({ force: true });
            });

            row.append(code, input);
            column.append(row);
          });
        }
        board.append(column);
      });

      area.replaceChildren(board);
    }

    /* Whether any hopper of the running job carries tracking state to
     * reset: tracked, or its pump marked off. The one question both the
     * toolbar's Reset tracking and the Station executor's resetTracking
     * ask before touching anything. */
    function hasTrackedHoppers(){
      return state.layers.some(L => L.hoppers.some(h => h.track || h.pumpOff));
    }

    /* The reset itself: every hopper untracked and its pump marked running.
     * The mutation only - no confirmation, no render, no save - so the two
     * callers share one definition of what a reset is and differ only in
     * how they ask and how they redraw. */
    function clearAllTracking(){
      state.layers.forEach(L => {
        L.hoppers.forEach(h => {
          h.track = false;
          h.pumpOff = false;
          delete h.pumpOffAt;
        });
      });
    }

    function resetTracking(){
      if (!hasTrackedHoppers()) return;

      const ok = confirm("Untrack all hoppers and clear their Pump off status?");
      if (!ok) return;

      clearAllTracking();

      rebuildUIFromState();
      saveSession();
      notifyActiveJobMutation({ immediate: true, kind: "reset-tracking" });
    }
    function resetAll(){
      const ok = confirm("Reset all fields?\\n\\nPress OK to reset.\\nPress Cancel to keep current values.");
      if (!ok) return;

      const clearSaved = confirm("Also clear saved session (autosave) data on this device?");
      if (clearSaved) clearSession();

      state.lineRate = 0;
      state.changeoverTime = "";
      state.changeoverSetAt = null;
      state.gauge = 0;
      state.hopperNamingLine9 = "standard";
      state.showPumpOffTracked = false;
      syncToggleUI("showPumpOffToggle", false);
      state.timelineNextResin = false;
      state.timelineSourceLabels = "hide";
      applyTimelineDisplayPrefs();
      state.prodResinLb = 0;
      state.scrapResinLb = 0;
      // Scoped to Current, same as everything else this function resets -
      // Next and its own lot map are untouched, exactly like state.nextRecipe
      // already is. Current hookup labels go with the Current recipe being
      // cleared here; the Next side is left alone.
      state.resinLots = {};
      state.hookupSources = { current: {}, next: window.PolynHookupSources?.normalizeStore(state.hookupSources).next || {} };

      ensureLayers();
      state.layers.forEach(L=>{
        L.layerPct = 0;
        state.offsets[L.name] = 0;
        L.hoppers.forEach((h,i)=>{
          h.pct = (i === 0) ? 100 : 0;
          h.weight = 0;
          h.resinName = "";
          h.track = false;
          h.pumpOff = false;
          delete h.pumpOffAt;
        });
      });
      state.layers.forEach(recomputeAutoH1);

      const lr = $("lineRate"); if (lr) lr.value = "0";
      const co = $("changeoverTime"); if (co) co.value = "";
      syncChangeoverTimeDisplay();
      // prodResinLb/scrapResinLb are synced from state by renderResinCalculator()
      // itself now (called via rebuildUIFromState below), same path session
      // restore and shared-job-apply already go through - no separate write needed.

      rebuildUIFromState();
      saveSession();
      notifyActiveJobMutation({ immediate: true, kind: "reset-all" });
    }



    // Focus: select all numeric fields, not resin names
    function selectAllSoon(el){
      if (!el) return;
      if (el.tagName === "SELECT") return;
      if (el.type === "checkbox" || el.type === "radio") return;
      if (el.readOnly || el.disabled) return;
      setTimeout(()=>{
        try{
          el.focus({preventScroll:true});
          if (typeof el.select === "function") el.select();
          if (typeof el.setSelectionRange === "function"){
            const v = el.value ?? "";
            el.setSelectionRange(0, String(v).length);
          }
        }catch(e){}
      }, 0);
    }
    document.addEventListener("focusin",(e)=>{
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA"){
        if (el.classList.contains("resinNameInput")) return;
        selectAllSoon(el);
      }
    });

    function applyMobileTimelineMode(enabled){
      state.mobileTimelineOnly = !!enabled;
      // The two "isolate this panel" modes are mutually exclusive - both
      // active at once would hide each other's panel and leave nothing shown.
      if (state.mobileTimelineOnly && state.mobileRecipeOnly){
        state.mobileRecipeOnly = false;
        document.body.setAttribute("data-mobile-recipe-only", "false");
        syncToggleUI("mobileRecipeToggle", false);
      }
      document.body.setAttribute("data-mobile-timeline-only", String(state.mobileTimelineOnly));
      if (state.mobileTimelineOnly && !isDesktopLayout()){
        const results = $("resultsBlock");
        if (results) results.open = true;
      }
      syncToggleUI("mobileTimelineToggle", state.mobileTimelineOnly);
    }

    function applyMobileRecipeMode(enabled){
      state.mobileRecipeOnly = !!enabled;
      if (state.mobileRecipeOnly && state.mobileTimelineOnly){
        state.mobileTimelineOnly = false;
        document.body.setAttribute("data-mobile-timeline-only", "false");
        syncToggleUI("mobileTimelineToggle", false);
      }
      document.body.setAttribute("data-mobile-recipe-only", String(state.mobileRecipeOnly));
      if (state.mobileRecipeOnly && !isDesktopLayout()){
        const splits = $("splitsBlock");
        if (splits) splits.open = true;
      }
      syncToggleUI("mobileRecipeToggle", state.mobileRecipeOnly);
    }

    let activeWorkspaceId = "resultsBlock";

    function saveWorkspacePreference(id){
      try{
        localStorage.setItem(LS_WORKSPACE_KEY, id);
      }catch(e){
        showStorageWarning("Workspace preference could not be saved on this device.");
      }
    }

    function loadWorkspacePreference(){
      try{
        const saved = localStorage.getItem(LS_WORKSPACE_KEY);
        return DETAILS_IDS.includes(saved) && document.getElementById(saved)?.classList.contains("workspacePanel")
          ? saved
          : "resultsBlock";
      }catch(e){
        return "resultsBlock";
      }
    }

    // RT Sync / Tools / Help fold away behind the rail's divider. Desktop
    // only: mobile keeps all seven destinations visible, but presents RT
    // Sync as a connection card and Tools / Help as compact support actions.
    //
    // Nothing here needs to force the group open when one of those three is
    // the active section: the collapse rule exempts .active, so whichever
    // one you are in stays on the rail by itself. Auto-expanding would only
    // undo a collapse the operator asked for.
    let workspaceNavExpanded = false;

    function saveNavExpandedPreference(expanded){
      try{
        localStorage.setItem(LS_NAV_EXPANDED_KEY, expanded ? "1" : "0");
      }catch(e){
        // Deliberately quiet, unlike the other preference writes. Losing this
        // costs the operator one click on the next load; a warning banner for
        // that would be louder than the thing it is reporting.
      }
    }

    function loadNavExpandedPreference(){
      try{
        return localStorage.getItem(LS_NAV_EXPANDED_KEY) === "1";
      }catch(e){
        return false;
      }
    }

    function setWorkspaceNavExpanded(expanded, { persist = true } = {}){
      workspaceNavExpanded = !!expanded;
      document.querySelector(".workspaceNav")?.classList.toggle("navExpanded", workspaceNavExpanded);
      const button = $("workspaceNavMore");
      if (button){
        button.setAttribute("aria-expanded", String(workspaceNavExpanded));
        button.title = workspaceNavExpanded
          ? "Hide Workspace & Support"
          : "Show Workspace & Support";
      }
      const label = $("workspaceNavMoreLabel");
      if (label) label.textContent = workspaceNavExpanded ? "Less" : "More";
      if (persist) saveNavExpandedPreference(workspaceNavExpanded);
    }

    function hookWorkspaceNavMore(){
      const button = $("workspaceNavMore");
      if (!button) return;
      button.addEventListener("click", ()=>setWorkspaceNavExpanded(!workspaceNavExpanded, { persist: isDesktopLayout() }));
      setWorkspaceNavExpanded(isDesktopLayout() ? loadNavExpandedPreference() : false, { persist: false });
    }

    // Line Setup no longer owns a workspace page. Output/Changeover editing
    // now lives in the always-visible status bar (desktop) or the mobile
    // production band, instead of a rail expansion panel - see
    // desktopProductionHost/mobileHost below. The layer-count picker moved
    // into Display settings (#displaySheetLayerHost, shared by desktop and
    // mobile - same dialog, two open triggers), not a Recipe-header-only
    // spot: it used to sit inline in Recipe's header next to the Summary/
    // Edit toggle, "in the way" of that row on every visit even though it's
    // an occasional, mostly-set-once control, and mobile had nowhere to
    // reach it at all. Relocating one shared node this way (not duplicating
    // markup) keeps applyLayerCountLock's existing hide-while-RT-Sync-
    // dictates-the-count behavior working unchanged regardless of platform.
    function placeProductionControlsForLayout(){
      const layerHost = $("displaySheetLayerHost");
      const desktopProductionHost = $("lineSetupBlock")?.querySelector(".setupLineConfiguration");
      const mobileHost = $("mobileProductionControls");
      const layerCount = $("setupLayerCountGroup");
      const production = $("lineRate")?.closest(".setupPrimaryFields");
      if (!layerHost || !desktopProductionHost || !mobileHost || !layerCount || !production) return;
      if (layerCount.parentElement !== layerHost) layerHost.append(layerCount);
      const productionHost = isDesktopLayout() ? desktopProductionHost : mobileHost;
      if (production.parentElement !== productionHost) productionHost.append(production);
    }

    function setWorkspacePanel(id, { persist = true, reveal = false } = {}){
      const target = document.getElementById(id);
      if (!target?.classList.contains("workspacePanel")) return;
      activeWorkspaceId = id;
      document.querySelectorAll(".workspaceContent > .workspacePanel").forEach(panel=>{
        panel.classList.toggle("desktop-active", panel.id === id);
        panel.classList.toggle("mobile-active", panel.id === id);
      });
      document.querySelectorAll(".workspaceNavButton").forEach(button=>{
        const active = button.dataset.workspaceTarget === id;
        button.classList.toggle("active", active);
        if (active) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      if (isDesktopLayout()){
        target.open = true;
        if (id === "lineSetupBlock") $("weightsBlock")?.setAttribute("open", "");
      }
      if (!isDesktopLayout()){
        closeFooterMenus();
        document.body.dataset.mobileWorkspace = "panel";
        $("appFooterMain")?.removeAttribute("aria-current");
        if (id === "toolsBlock") document.body.dataset.mobileTools = "home";
        // Notes (mobile-only, see notes-ui.js) always opens on its list, the
        // same way Tools always opens on its home grid.
        if (id === "notesBlock") document.body.dataset.mobileNotes = "list";
        if (!target.open) target.open = true;
      }
      if (persist) saveWorkspacePreference(id);
      if (reveal && !isDesktopLayout()){
        requestAnimationFrame(()=>target.scrollIntoView({ behavior:"smooth", block:"start" }));
      }
      if (!isDesktopLayout()) recordMobileNavState();
    }

    function showMobileWorkspaceHome(){
      if (isDesktopLayout()) return;
      setWorkspaceNavExpanded(false, { persist: false });
      document.body.dataset.mobileWorkspace = "home";
      closeFooterMenus();
      $("appFooterMain")?.setAttribute("aria-current", "page");
      document.querySelectorAll(".workspaceNavButton").forEach(button=>{
        button.classList.remove("active");
        button.removeAttribute("aria-current");
      });
      recordMobileNavState();
    }

    /* ============================================================
     *   Mobile footer Back / Forward (concept 7)
     * ============================================================
     * A browser-style visited-view history for the mobile shell only.
     * The stack itself lives in the pure PolynMobileNavHistory module;
     * everything here is the app-side integration: turn the live mobile
     * nav state (body dataset + activeWorkspaceId) into a comparable
     * descriptor, feed each newly-reached view in, and re-apply whatever
     * Back / Forward hand back.
     *
     * A "view" is deliberately coarse: Home, or a workspace panel, plus
     * the single drill-in sub-state that restores cleanly - Tools grid vs
     * a specific tool. In-panel toggles (Recipe Summary/Edit etc.) are not
     * history steps, and the Notes list/editor split is left to Notes' own
     * header Back button: the editor cannot be re-entered from history
     * without a re-selected note, so tracking it would only add a Back
     * press that lands right back on the list. See "Known limitations".
     *
     * Re-applying a remembered view calls the same showMobileWorkspace
     * Home / setWorkspacePanel functions a tap would, with persist:false
     * so walking history never rewrites the saved-workspace preference or
     * emits an RT Sync mutation. applyingMobileNav suppresses the record
     * hooks those calls would otherwise fire; the MutationObserver's
     * record() is additionally a no-op because the state it captures then
     * equals the entry just applied. */
    const mobileNavHistory = window.PolynMobileNavHistory?.createNavHistory?.({
      equals: sameMobileNavEntry
    }) || null;
    let applyingMobileNav = false;

    function sameMobileNavEntry(a, b){
      return !!a && !!b
        && a.workspace === b.workspace
        && a.panelId === b.panelId
        && a.tools === b.tools;
    }

    function captureMobileNavState(){
      const workspace = document.body.dataset.mobileWorkspace === "panel" ? "panel" : "home";
      const panelId = workspace === "panel" ? (activeWorkspaceId || "") : "";
      return {
        workspace,
        panelId,
        tools: panelId === "toolsBlock"
          ? (document.body.dataset.mobileTools === "panel" ? "panel" : "home")
          : ""
      };
    }

    function refreshFooterNavButtons(){
      const back = $("appFooterBack");
      const forward = $("appFooterForward");
      if (back) back.disabled = !mobileNavHistory?.canGoBack();
      if (forward) forward.disabled = !mobileNavHistory?.canGoForward();
    }

    function recordMobileNavState(){
      if (!mobileNavHistory || applyingMobileNav || isDesktopLayout()) return;
      mobileNavHistory.record(captureMobileNavState());
      refreshFooterNavButtons();
    }

    function applyMobileNavState(state){
      if (!state || isDesktopLayout()) return;
      applyingMobileNav = true;
      try{
        if (state.workspace !== "panel" || !state.panelId){
          showMobileWorkspaceHome();
        } else {
          setWorkspacePanel(state.panelId, { persist: false });
          if (state.panelId === "toolsBlock"){
            // The last-selected tool panel is still in the DOM (only
            // hidden), so re-revealing it is just this flag.
            document.body.dataset.mobileTools = state.tools === "panel" ? "panel" : "home";
          }
        }
      } finally {
        applyingMobileNav = false;
      }
      refreshFooterNavButtons();
    }

    function goMobileNavBack(){
      if (!mobileNavHistory?.canGoBack()) return false;
      applyMobileNavState(mobileNavHistory.back());
      return true;
    }

    function goMobileNavForward(){
      if (!mobileNavHistory?.canGoForward()) return false;
      applyMobileNavState(mobileNavHistory.forward());
      return true;
    }

    function setupMobileNavHistory(){
      if (!mobileNavHistory) return;
      $("appFooterBack")?.addEventListener("click", goMobileNavBack);
      $("appFooterForward")?.addEventListener("click", goMobileNavForward);
      // The Tools grid -> tool drill-in is written by selectToolPanel /
      // #mobileToolsBack, not the two functions above - observe the body
      // flags so those transitions still become history steps. record()'s
      // dedupe makes the overlap with the explicit hooks in
      // showMobileWorkspaceHome / setWorkspacePanel harmless.
      new MutationObserver(recordMobileNavState).observe(document.body, {
        attributes: true,
        attributeFilter: ["data-mobile-workspace", "data-mobile-tools"]
      });
      recordMobileNavState();
      refreshFooterNavButtons();
    }

    // Android hardware/gesture Back. The only entry point android-back-
    // button.js calls - everything it needs to decide "was this handled"
    // lives here, reading this module's own real state and calling its own
    // real close/exit functions, never guessing from arbitrary DOM
    // structure. Order matches the requested priority: topmost
    // dialog/sheet, then Bulk Edit, then Rearrange, then Tool->Tools,
    // section->Main. Returns false only when there is truly nothing for
    // Back to do here (caller then minimizes the app). Help has no nested
    // panel state of its own any more - like every other section, an open
    // topic is just an in-place <details>, so Back from Help always goes
    // straight to Main via the section->Main branch below.
    //
    // Deliberately NOT covered here: the small contextual <details>
    // popovers (the Smart Hoppers wrench, Tools index dropdown, Workspace
    // Configuration overflow menu, etc). Each manages its own outside-
    // tap/Escape dismissal independently and there's no shared registry of
    // "currently open small popovers" to hook into without inventing one -
    // that's more than this pass's "smallest possible API" scope. A tap
    // elsewhere already dismisses them, so this is a minor gap, not a
    // trap.
    function handleAndroidBack(){
      const dialog = document.querySelector("dialog[open]");
      if (dialog){ dialog.close(); return true; }

      if (activeFooterSheetName){ window.PolynFooterSheetUI.close(); return true; }
      if (weightsBulkModeActive){ exitWeightsBulkModeFn?.(); return true; }
      if (splitsBulkModeActive){ exitSplitsBulkModeFn?.(); return true; }

      if (hopperRearrangement?.active){ exitRearrangeModeFn?.(); return true; }

      if (!isDesktopLayout() && document.body.dataset.mobileWorkspace === "panel"){
        if (activeWorkspaceId === "toolsBlock" && document.body.dataset.mobileTools === "panel"){
          $("mobileToolsBack")?.click();
          return true;
        }
        // Notes editor -> Notes list, reusing the same Back button the header
        // shows, before the section -> Main fallback below.
        if (activeWorkspaceId === "notesBlock" && document.body.dataset.mobileNotes === "editor"){
          $("notesBackBtn")?.click();
          return true;
        }
        showMobileWorkspaceHome();
        return true;
      }

      return false;
    }
    window.handleAndroidBack = handleAndroidBack;

    let activeFooterSheetName = "";
    let activeFooterSheetTrigger = null;

    function footerSheetPairs(){
      return {
        display: [$("appFooterDisplay"), $("displaySheet")],
        // Two real triggers share this one sheet - the desktop bell
        // (nonmodal popover, see isDesktopNotificationsPopover) and the
        // mobile footer bell (modal sheet, same as Display/Account there).
        // Each trigger's own click handler passes itself as the requested
        // trigger (see openDisplaySheet for the established pattern), so
        // only one needs to be the registered default here.
        notifications: [$("desktopNotificationsToggle"), $("footerNotificationsMenu")],
        // Timeline Display gear. Anchored non-modal popover on desktop, modal
        // bottom sheet on touch - the same split as notifications.
        timelineDisplay: [$("timelineDisplayToggle"), $("timelineDisplaySheet")]
      };
    }

    function footerSheetFocusable(sheet){
      return Array.from(sheet?.querySelectorAll('button:not([disabled]):not([hidden]),select:not([disabled]),input:not([disabled]),[href],[tabindex]:not([tabindex="-1"])') || [])
        .filter(element=>!element.closest("[hidden]") && element.getClientRects().length > 0);
    }

    function isDesktopNotificationsPopover(name = activeFooterSheetName){
      return name === "notifications" && isDesktopLayout();
    }

    // Sheets that present as an anchored, non-modal popover on desktop (with
    // the workspace left interactive) rather than a modal bottom sheet: the
    // notification center and the Timeline Display gear.
    function isDesktopPopover(name = activeFooterSheetName){
      return isDesktopLayout() && (name === "notifications" || name === "timelineDisplay");
    }

    function desktopPopoverWidth(sheet){
      return sheet?.id === "footerNotificationsMenu" ? 380 : 290;
    }

    function positionDesktopPopover(trigger = activeFooterSheetTrigger, sheet = footerSheetPairs()[activeFooterSheetName]?.[1]){
      if (!trigger || !sheet?.open || !isDesktopPopover()) return;
      const triggerRect = trigger.getBoundingClientRect();
      const viewportMargin = 14;
      const gap = 8;
      const width = Math.min(desktopPopoverWidth(sheet), window.innerWidth - (viewportMargin * 2));
      const height = sheet.getBoundingClientRect().height;
      const left = Math.max(viewportMargin, Math.min(triggerRect.right - width, window.innerWidth - width - viewportMargin));
      const below = triggerRect.bottom + gap;
      const top = below + height <= window.innerHeight - viewportMargin
        ? below
        : Math.max(viewportMargin, triggerRect.top - height - gap);
      sheet.style.left = `${Math.round(left)}px`;
      sheet.style.top = `${Math.round(top)}px`;
      sheet.style.right = "auto";
      sheet.style.bottom = "auto";
    }

    function closeFooterSheets({ returnFocus = true } = {}){
      const focusTarget = activeFooterSheetTrigger;
      focusTarget?.setAttribute("aria-expanded", "false");
      activeFooterSheetName = "";
      activeFooterSheetTrigger = null;
      Object.values(footerSheetPairs()).forEach(([toggle, sheet])=>{
        toggle?.setAttribute("aria-expanded", "false");
        if (sheet?.open) sheet.close();
        if (sheet?.dataset.presentation === "popover"){
          delete sheet.dataset.presentation;
          sheet.style.removeProperty("left");
          sheet.style.removeProperty("top");
          sheet.style.removeProperty("right");
          sheet.style.removeProperty("bottom");
        }
      });
      const backdrop = $("footerSheetBackdrop");
      if (backdrop) backdrop.hidden = true;
      const main = document.querySelector("body > main");
      if (main) main.inert = false;
      if (returnFocus && focusTarget) requestAnimationFrame(()=>focusTarget.focus());
    }

    function setFooterSheetOpen(name, open, requestedTrigger){
      const pairs = footerSheetPairs();
      const pair = pairs[name];
      if (!pair) { closeFooterSheets(); return; }
      const [defaultTrigger, sheet] = pair;
      const trigger = requestedTrigger || defaultTrigger;
      const alreadyOpen = activeFooterSheetName === name && !!sheet?.open;
      if (!open || alreadyOpen){ closeFooterSheets(); return; }

      closeFooterSheets({ returnFocus:false });
      activeFooterSheetName = name;
      activeFooterSheetTrigger = trigger;
      Object.entries(pairs).forEach(([key, pairValue])=>{
        const [toggle] = pairValue;
        toggle?.setAttribute("aria-expanded", String(key === name));
      });
      trigger?.setAttribute("aria-expanded", "true");
      const nonmodalPopover = isDesktopPopover(name);
      if (sheet){
        sheet.setAttribute("aria-modal", String(!nonmodalPopover));
        if (nonmodalPopover) sheet.dataset.presentation = "popover";
        else delete sheet.dataset.presentation;
      }
      // show(), rather than showModal(), keeps the persistent footer operable
      // so the active control can toggle its sheet and sibling controls can
      // replace it. Focus trapping and the backdrop are managed below.
      if (sheet?.show) sheet.show();
      else if (sheet) sheet.open = true;
      const backdrop = $("footerSheetBackdrop");
      if (backdrop) backdrop.hidden = nonmodalPopover;
      const main = document.querySelector("body > main");
      if (main) main.inert = !nonmodalPopover;
      requestAnimationFrame(()=>{
        if (nonmodalPopover) positionDesktopPopover(trigger, sheet);
        const first = footerSheetFocusable(sheet)[0];
        (first || sheet)?.focus();
      });
    }

    function closeFooterMenus(options){
      closeFooterSheets(options);
    }

    function openDisplaySheet(event){
      event?.stopPropagation?.();
      const trigger = event?.currentTarget || $("appFooterDisplay");
      setFooterSheetOpen("display", true, trigger);
    }

    window.PolynFooterSheetUI = { close:()=>closeFooterSheets({ returnFocus:false }) };

    /* ============================
     * Responsive layout mode
     *
     * Exactly two structural shells exist: desktop (a fine pointer on a
     * wide viewport) and the touch/mobile shell (everything else - a phone,
     * a tablet, an unfolded foldable at any width, or a narrow desktop
     * browser window). There is no third "tablet" shell and no
     * intermediate structural mode: a coarse-pointer device of any size
     * gets exactly the same DOM as a phone. Width alone only ever adjusts
     * *presentation* within that one touch shell (see the shell-scoped
     * wide-touch CSS tier in styles.css, keyed off min-width: 701px with
     * no pointer requirement and no JS involvement) - never which
     * structural branch a renderer takes.
     *
     * renderWeightsArea() and renderSplitsArea() do not merely restyle at a
     * breakpoint - they build structurally different DOM on each side of
     * the desktop/touch boundary (renderMobileWeightsArea vs the desktop
     * matrix; compactMobileRecipe vs the full recipe grid). Nothing re-ran
     * them when the viewport crossed that boundary, so after a resize the
     * markup still belonged to the previous shell. That is the whole
     * reason Receiver Weights broke on repeated resizes and why reloading
     * "fixed" it: the reload simply re-ran the renderers under the new
     * breakpoint. On a foldable there is no reload, so the stale layout
     * was permanent.
     *
     * These matchMedia lists are the single source of truth, created once
     * and listened to once (no duplicate listeners can accumulate, and no
     * per-pixel resize handler is involved). Re-rendering happens only when
     * the desktop/touch boundary is actually crossed, so ordinary resizes -
     * and typing - are never interrupted.
     * ============================ */
    const layoutModeQueries = Object.freeze({
      // Kept identical to the width breakpoints the stylesheet already
      // uses, so CSS and JS can never disagree about which shell is active.
      // "and (pointer: fine)" is what actually fixes the >900px foldable
      // case: width alone used to be sufficient for desktop, which is
      // exactly why an unfolded/rotated Fold - wide, but touch, and so
      // reporting a coarse primary pointer - was misclassified as desktop.
      // A mouse always reports "fine", so an ordinary desktop is completely
      // unaffected by this condition.
      desktop: window.matchMedia("(min-width: 901px) and (pointer: fine)"),
      compactRecipe: window.matchMedia("(max-width: 700px)")
    });

    // Single source of truth for the desktop/touch-shell split that every
    // structural layout branch in the app needs, as a plain binary choice
    // (which is also exactly what the stylesheet's own desktop-shell media
    // query tests). Every one of those branches used to re-derive the
    // boundary itself via its own fresh call to the width-only desktop
    // media query, with no pointer condition - stale as of the foldable
    // fix, and each one a place CSS and JS could silently disagree about
    // whether a wide, coarse-pointer foldable was "desktop". They now all
    // read this one function instead, which reads the one query object
    // every other layout decision in the app already reads.
    function isDesktopLayout(){
      return layoutModeQueries.desktop.matches;
    }

    // Whether the first layer's percentage auto-derives (see
    // recomputeAutoFirstLayerPct). Compact phone Recipe view only, for now -
    // the same <=700px breakpoint the reworked-grid decision uses.
    function autoFirstLayerPctActive(){
      return layoutModeQueries.compactRecipe.matches;
    }

    // One canonical DOM signal mirrors the structural decision above so CSS
    // can combine the chosen shell with available width. Pointer capability
    // decides only the structural desktop/touch boundary; once touch wins,
    // <=700px is Compact Touch and >=701px is Wide Touch regardless of the
    // pointer value reported by a browser preview or emulator.
    function applyShellAttribute(desktop = isDesktopLayout()){
      const shell = desktop ? "desktop" : "touch";
      if (document.body.dataset.shell !== shell) document.body.dataset.shell = shell;
      return shell;
    }

    // What the DOM was last *built* for, as opposed to what the viewport
    // currently is. Only a difference between the two forces a re-render.
    let renderedIsDesktop = null;
    let renderedCompactRecipe = null;

    function syncLayoutMode({ rerender = true } = {}){
      const desktop = isDesktopLayout();
      const compactRecipe = layoutModeQueries.compactRecipe.matches;
      const changed = desktop !== renderedIsDesktop || compactRecipe !== renderedCompactRecipe;
      applyShellAttribute(desktop);
      // Scan Recipe remains a touch tool. A panel left open before a
      // fine-pointer layout change must not become an empty desktop view.
      if (desktop && !$("recipeScanTool")?.hidden) selectToolPanel("shortFootageTool");
      renderedIsDesktop = desktop;
      renderedCompactRecipe = compactRecipe;
      // A touch-only palette falls back while a fine-pointer desktop is in
      // use, but its saved preference is restored when returning to touch.
      if (changed) applyTheme(state.theme || "industrial-slate");
      placeProductionControlsForLayout();
      if (!changed || !rerender) return changed;
      syncRecipePageUI();
      // Rebuild exactly the surfaces whose markup depends on the boundary
      // that just moved. Both renderers read live state, so this restores
      // the correct structure without touching any stored values.
      applySurfaceStyle(state.surfaceStyle);
      renderWeightsArea();
      renderSplitsArea();
      validateAndCompute();
      return changed;
    }

    function watchLayoutMode(){
      const onChange = ()=> syncLayoutMode();
      Object.values(layoutModeQueries).forEach(query=>{
        // addEventListener is the modern form; addListener is the fallback
        // for older WebViews. Registered once per query, at wire-up time.
        if (typeof query.addEventListener === "function") query.addEventListener("change", onChange);
        else if (typeof query.addListener === "function") query.addListener(onChange);
      });
    }

    function syncWorkspaceForViewport(){
      const desktop = isDesktopLayout();
      const headerSvg = document.querySelector(".site-header svg");
      if (headerSvg){
        headerSvg.setAttribute("viewBox", desktop ? "0 125 1280 105" : "0 0 1280 240");
      }
      if (desktop){
        // The footer (and its Back / Forward history) is mobile-only -
        // drop the stack so a later return to the mobile shell starts
        // clean rather than resuming a trail from before the resize.
        mobileNavHistory?.reset();
        refreshFooterNavButtons();
        setWorkspacePanel(activeWorkspaceId);
      }
      if (!desktop){
        if (!document.body.dataset.mobileWorkspace) showMobileWorkspaceHome();
        recordMobileNavState();
      }
      if (!desktop && state.mobileTimelineOnly){
        const results = $("resultsBlock");
        if (results) results.open = true;
      }
      if (!desktop && state.mobileRecipeOnly){
        const splits = $("splitsBlock");
        if (splits) splits.open = true;
      }
      syncToggleUI("mobileTimelineToggle", state.mobileTimelineOnly);
      syncToggleUI("mobileRecipeToggle", state.mobileRecipeOnly);
    }

    function rebuildUIFromState(payloadMaybe){
      ensureLayers();
      syncDerivedHopperNaming(lineSync?.getState?.(), { rerender:false });
      renderWeightsArea();
      renderSplitsArea();
      renderResinCalculator();
      updateLayerMetaDisplays();
      applyTimelineDisplayPrefs();

      if (payloadMaybe && typeof payloadMaybe === "object"){
        const o = payloadMaybe.blocksOpen;
        if (o && typeof o === "object"){
          Object.entries(o).forEach(([id, isOpen])=>{
            const el = document.getElementById(id);
            if (el && typeof isOpen === "boolean") el.open = isOpen;
          });
        }
      }

      validateAndCompute();
    }

    function hookDetailsPersistence(){
      DETAILS_IDS.forEach(id=>{
        const el = document.getElementById(id);
        if (el) el.addEventListener("toggle", saveSession);
      });
    }

    // On mobile, the top-level cards stack vertically with no shared height
    // budget - leaving several open at once means a lot of scrolling to get
    // back to any one of them. Opening one now closes whichever other one
    // was open, so only one card is ever expanded at a time. Desktop is
    // unaffected: it already shows a single panel via setWorkspacePanel's
    // own .desktop-active mechanism, not by closing <details> elements.
    function hookMobileAccordion(){
      const panels = Array.from(document.querySelectorAll(".workspaceContent > .workspacePanel"));
      panels.forEach(panel=>{
        panel.addEventListener("toggle", ()=>{
          if (!panel.open) return;
          if (isDesktopLayout()) return;
          // Restoring an open <details> from saved session state can emit a
          // toggle during startup. The tile home is authoritative until an
          // explicit tile click changes the mobile workspace to "panel".
          if (document.body.dataset.mobileWorkspace !== "panel") return;
          panels.forEach(other=>{ if (other !== panel && other.open) other.open = false; });
          setWorkspacePanel(panel.id, { reveal: false, persist: panel.id !== "notesBlock" });
        });
      });
    }
  function fmtRelFromNow(dateObj){
    if (!dateObj) return "—";
    const ms = dateObj.getTime() - Date.now();
    const mins = Math.round(ms / 60000);

    if (mins <= 0) return "now";
    if (mins < 60) return `in ${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `in ${h}h ${String(m).padStart(2,"0")}m`;
  }

  function fmtAgo(setAtMs){
    if (!Number.isFinite(setAtMs)) return "";
    const mins = Math.max(0, Math.round((Date.now() - setAtMs) / 60000));
    if (mins < 60) return `${mins}m ago`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m ago` : `${h}h ago`;
  }

  function updateChangeoverCountdown(){
    const el = $("workspaceChangeoverCountdownStatus");
    if (el){
      const changeoverDate = parseChangeoverDate(state.changeoverTime);
      const stale = !!changeoverDate && isChangeoverStale(state.changeoverSetAt);
      el.classList.toggle("stale", stale);
      if (!changeoverDate){
        el.title = "";
        el.textContent = "Not set";
      } else {
        el.textContent = stale ? "Needs update" : fmtRelFromNow(changeoverDate);
        el.title = stale ? `Changeover time was last set ${fmtAgo(state.changeoverSetAt)} — confirm or update it.` : "";
      }
    }
  }

  function updateFooterNext(flat, changeoverDate){
    const msgEl = document.getElementById("footerMsg");
    const subEl = document.getElementById("footerSub");
    const tileEl = document.getElementById("workspaceTimelineStatus");

    const setDesktopRailTimeline = (timeText = "")=>{
      const match = String(timeText).match(/^(\d{1,2}:\d{2})(?:\s+([AP]M))?$/);
      const clock = match?.[1] || "—";
      const period = match?.[2] || "";
      const metric = $("desktopRailTimelineMetric");
      if (metric) metric.textContent = clock;
      const metricLabel = $("desktopRailTimelineMetricLabel");
      if (metricLabel) metricLabel.textContent = period || "next";
    };

    const setNextStatus = (message, detail, { stale=false, tile=message, tileState="info", railTime="" } = {})=>{
      if (msgEl) msgEl.textContent = message;
      if (subEl) subEl.textContent = detail;
      if (tileEl){
        tileEl.textContent = tile;
        tileEl.closest(".workspaceNavButton")?.setAttribute("data-status", tileState);
      }
      if (msgEl) msgEl.classList.toggle("stale", stale);
      setDesktopRailTimeline(railTime);
    };

    if (!flat || flat.length === 0){
      setNextStatus("No tracked hoppers", "Track a resin to see the next action", { tileState:"neutral" });
      return;
    }

    const changeoverStale = !!changeoverDate && isChangeoverStale(state.changeoverSetAt);
    if (changeoverStale){
      setNextStatus(
        "Changeover time may be outdated",
        `Last set ${fmtAgo(state.changeoverSetAt)} — update it to see accurate pump-off timing`,
        { stale: true, tile:"Update changeover time", tileState:"warn" }
      );
      return;
    }

    // Prefer “pump off by” (startByDate) when changeover is set; otherwise soonest empty.
    let next = null;

    if (changeoverDate){
      const candidates = flat
        .filter(x => x.startByDate && Number.isFinite(x.totalMinutes) && !x.pumpOff);
      candidates.sort((a,b)=>a.startByDate.getTime()-b.startByDate.getTime());
      next = candidates[0] || null;

      if (next){
        const minutesUntil = Math.ceil((next.startByDate.getTime() - Date.now()) / 60000);
        const tile = minutesUntil <= 0
          ? `${next.hopperLabel} pump-off due`
          : (minutesUntil < 60
            ? `Next: ${next.hopperLabel} in ${minutesUntil} min`
            : `Next: ${next.hopperLabel} at ${fmtTime(next.startByDate)}`);
        setNextStatus(
          `Next pump off: ${next.hopperLabel}${next.resinName ? ` • ${next.resinName}` : ""}`,
          `${next.startByText} • Changeover ${fmtTime(changeoverDate)}`,
          { tile, tileState:minutesUntil <= 0 ? "warn" : "info", railTime:fmtTime(next.startByDate) }
        );
        return;
      }
    }

    // Fallback: soonest empty (if no changeover or no valid start-by)
    const candidates2 = flat
      .filter(x => Number.isFinite(x.minutesToEmpty) && x.minutesToEmpty >= 0 && !x.pumpOff)
      .sort((a,b)=>a.minutesToEmpty-b.minutesToEmpty);

    next = candidates2[0] || null;

    if (next){
      const minutes = Math.max(0, Math.ceil(next.minutesToEmpty));
      setNextStatus(
        `Soonest empty: ${next.hopperLabel}${next.resinName ? ` • ${next.resinName}` : ""}`,
        next.timeText,
        {
          tile:minutes < 60 ? `Next: ${next.hopperLabel} in ${minutes} min` : `Next: ${next.hopperLabel} in ${Math.ceil(minutes / 60)} hr`,
          railTime:fmtTime(new Date(Date.now() + minutes * 60000))
        }
      );
    } else {
      setNextStatus(
        "No upcoming hoppers",
        "All tracked hoppers are checked off or missing data",
        { tile:"Tracked data unavailable", tileState:"warn" }
      );
    }
  }

  function updateShortFootageCalculator(){
    const actualInput = $("shortActualWeight");
    const targetInput = $("shortTargetFootage");
    const lastGoodInput = $("shortLastGoodWeight");
    const resultEl = $("shortFootageResult");
    const messageEl = $("shortFootageMessage");
    if (!actualInput || !targetInput || !lastGoodInput || !resultEl || !messageEl) return;

    const inputs = [
      [actualInput, "Actual weight"],
      [targetInput, "Target footage"],
      [lastGoodInput, "Last good weight"]
    ];
    let invalidMessage = "";
    const values = inputs.map(([input,label])=>{
      const result = validation.validateNumber(input.value, { min: 0, label });
      input.setCustomValidity(result.valid ? "" : result.message);
      input.setAttribute("aria-invalid", String(!result.valid));
      input.title = result.valid ? "" : result.message;
      if (!result.valid && !invalidMessage) invalidMessage = result.message;
      return result.valid ? result.value : null;
    });

    if (invalidMessage){
      resultEl.textContent = "—";
      messageEl.textContent = invalidMessage;
      return;
    }
    if (inputs.some(([input])=>input.value.trim() === "")){
      resultEl.textContent = "—";
      messageEl.textContent = "Enter all three values.";
      return;
    }
    if (values[2] === 0){
      const message = "Last good weight must be greater than 0.";
      lastGoodInput.setCustomValidity(message);
      lastGoodInput.setAttribute("aria-invalid", "true");
      lastGoodInput.title = message;
      resultEl.textContent = "—";
      messageEl.textContent = message;
      return;
    }

    const shortFootage = (values[0] * values[1]) / values[2];
    resultEl.textContent = `${shortFootage.toLocaleString([], { maximumFractionDigits: 2 })} ft`;
    messageEl.textContent = "Calculated from the entered weights and target footage.";
  }

  /* Winding Tension
   * ------------------------------------------------------------------
   * All of the arithmetic, the band table and both display roundings live
   * in winding-tension.js, so this function only moves values between the
   * fields and the result surface. The surface stays [hidden] until a
   * complete, valid entry produces a result: a half-typed gauge must never
   * leave a stale recommendation on screen for an operator to read as
   * current.
   */
  function updateWindingTensionCalculator(){
    const thicknessInput = $("windingFilmThickness");
    const widthInput = $("windingRollWidth");
    const upsInput = $("windingUps");
    const resultEl = $("windingTensionResult");
    const messageEl = $("windingTensionMessage");
    if (!windingTension || !thicknessInput || !widthInput || !upsInput || !resultEl || !messageEl) return;

    const clearValidity = input=>{
      input.setCustomValidity("");
      input.setAttribute("aria-invalid", "false");
      input.title = "";
    };
    [thicknessInput, widthInput, upsInput].forEach(clearValidity);

    const withoutResult = message=>{
      resultEl.hidden = true;
      messageEl.textContent = message;
    };

    if (thicknessInput.value.trim() === "" || widthInput.value.trim() === ""){
      withoutResult("Enter film thickness and roll width.");
      return;
    }

    const result = windingTension.calculate({
      filmThicknessMil: thicknessInput.value,
      rollWidthIn: widthInput.value,
      ups: upsInput.value.trim() === "" ? 1 : upsInput.value
    });

    if (!result.valid){
      [
        [thicknessInput, /film thickness/i],
        [widthInput, /roll width/i],
        [upsInput, /ups/i]
      ].forEach(([input, matcher])=>{
        const message = result.errors.find(text=>matcher.test(text));
        if (!message) return;
        input.setCustomValidity(message);
        input.setAttribute("aria-invalid", "true");
        input.title = message;
      });
      withoutResult(result.errors[0]);
      return;
    }

    const pli = windingTension.formatPli(result.pli);
    $("windingTensionTarget").textContent = windingTension.formatTension(result.target);
    $("windingTensionPli").textContent = pli;
    $("windingTensionMin").textContent = windingTension.formatTension(result.min);
    $("windingTensionRangeTarget").textContent = windingTension.formatTension(result.target);
    $("windingTensionMax").textContent = windingTension.formatTension(result.max);
    $("windingTensionWind").textContent = result.wind;
    $("windingTensionTaper").textContent = result.taper;
    // Sourced from the module rather than retyped here, so the wording an
    // operator reads and the wording the tests pin cannot drift apart.
    $("windingTensionNotice").textContent = windingTension.NOTICE;
    resultEl.hidden = false;
    messageEl.textContent = `Calculated at ${pli} PLI of web width.`;
  }

  function clearWindingTensionCalculator(){
    const thicknessInput = $("windingFilmThickness");
    const widthInput = $("windingRollWidth");
    const upsInput = $("windingUps");
    if (!thicknessInput || !widthInput || !upsInput) return;
    thicknessInput.value = "";
    widthInput.value = "";
    upsInput.value = "1";
    updateWindingTensionCalculator();
  }

  function updateHopperWeightCalculator(){
    const circumferenceInput = $("hopperCircumference");
    const heightInput = $("hopperUsableHeight");
    const bulkInput = $("hopperBulkDensity");
    const polymerInput = $("hopperPolymerDensity");
    const packingInput = $("hopperPackingFactor");
    const resultEl = $("hopperWeightResult");
    const messageEl = $("hopperWeightMessage");
    if (
      !circumferenceInput || !heightInput || !bulkInput || !polymerInput ||
      !packingInput || !resultEl || !messageEl
    ) return;

    const clearValidity = input=>{
      input.setCustomValidity("");
      input.setAttribute("aria-invalid", "false");
      input.title = "";
    };
    [circumferenceInput, heightInput, bulkInput, polymerInput, packingInput].forEach(clearValidity);

    const requiredInputs = [
      [circumferenceInput, "Hopper circumference"],
      [heightInput, "Hopper usable height"]
    ];
    let invalidMessage = "";
    const dimensions = requiredInputs.map(([input,label])=>{
      const result = validation.validateNumber(input.value, { min: 0, label });
      if (!result.valid){
        input.setCustomValidity(result.message);
        input.setAttribute("aria-invalid", "true");
        input.title = result.message;
        if (!invalidMessage) invalidMessage = result.message;
      }
      return result.valid ? result.value : null;
    });

    if (invalidMessage){
      resultEl.textContent = "—";
      messageEl.textContent = invalidMessage;
      return;
    }
    if (requiredInputs.some(([input])=>input.value.trim() === "")){
      resultEl.textContent = "—";
      messageEl.textContent = "Enter hopper circumference and usable height.";
      return;
    }
    const zeroDimensionIndex = dimensions.findIndex(value=>value === 0);
    if (zeroDimensionIndex >= 0){
      const [input,label] = requiredInputs[zeroDimensionIndex];
      const message = `${label} must be greater than 0.`;
      input.setCustomValidity(message);
      input.setAttribute("aria-invalid", "true");
      input.title = message;
      resultEl.textContent = "—";
      messageEl.textContent = message;
      return;
    }

    const useDirectBulkDensity = bulkInput.value.trim() !== "";
    let bulkDensity;
    let densityMessage;
    if (useDirectBulkDensity){
      const result = validation.validateNumber(bulkInput.value, { min: 0, label: "Resin bulk density" });
      if (!result.valid || result.value === 0){
        const message = result.valid ? "Resin bulk density must be greater than 0." : result.message;
        bulkInput.setCustomValidity(message);
        bulkInput.setAttribute("aria-invalid", "true");
        bulkInput.title = message;
        resultEl.textContent = "—";
        messageEl.textContent = message;
        return;
      }
      bulkDensity = result.value;
      densityMessage = `Using entered bulk density: ${bulkDensity.toLocaleString([], { maximumFractionDigits: 2 })} lb/ft³.`;
    } else {
      if (polymerInput.value.trim() === ""){
        resultEl.textContent = "—";
        messageEl.textContent = "Enter resin bulk density or polymer density.";
        return;
      }
      const polymerResult = validation.validateNumber(
        polymerInput.value,
        { min: 0, label: "Polymer density" }
      );
      const packingResult = validation.validateNumber(
        packingInput.value,
        { min: 0.58, max: 0.68, label: "Packing factor" }
      );
      for (const [input,result] of [[polymerInput,polymerResult], [packingInput,packingResult]]){
        if (!result.valid){
          input.setCustomValidity(result.message);
          input.setAttribute("aria-invalid", "true");
          input.title = result.message;
          resultEl.textContent = "—";
          messageEl.textContent = result.message;
          return;
        }
      }
      if (polymerResult.value === 0){
        const message = "Polymer density must be greater than 0.";
        polymerInput.setCustomValidity(message);
        polymerInput.setAttribute("aria-invalid", "true");
        polymerInput.title = message;
        resultEl.textContent = "—";
        messageEl.textContent = message;
        return;
      }
      bulkDensity = calculators.estimateBulkDensity(polymerResult.value, packingResult.value);
      densityMessage = `Estimated bulk density: ${bulkDensity.toLocaleString([], { maximumFractionDigits: 2 })} lb/ft³.`;
    }

    const hopperWeight = calculators.calculateHopperWeight(dimensions[0], dimensions[1], bulkDensity);
    resultEl.textContent = `${Math.round(hopperWeight).toLocaleString()} lb`;
    messageEl.textContent = densityMessage;
  }

  function updateHopperVolumeWeightCalculator(){
    const volumeInput = $("hopperVolumeGallons");
    const bulkInput = $("hopperVolumeBulkDensity");
    const polymerInput = $("hopperVolumePolymerDensity");
    const packingInput = $("hopperVolumePackingFactor");
    const resultEl = $("hopperVolumeWeightResult");
    const messageEl = $("hopperVolumeWeightMessage");
    if (
      !volumeInput || !bulkInput || !polymerInput ||
      !packingInput || !resultEl || !messageEl
    ) return;

    const clearValidity = input=>{
      input.setCustomValidity("");
      input.setAttribute("aria-invalid", "false");
      input.title = "";
    };
    [volumeInput, bulkInput, polymerInput, packingInput].forEach(clearValidity);

    if (volumeInput.value.trim() === ""){
      resultEl.textContent = "—";
      messageEl.textContent = "Enter hopper volume and either density value.";
      return;
    }

    const volumeResult = validation.validateNumber(volumeInput.value, { min: 0, label: "Hopper volume" });
    if (!volumeResult.valid){
      volumeInput.setCustomValidity(volumeResult.message);
      volumeInput.setAttribute("aria-invalid", "true");
      volumeInput.title = volumeResult.message;
      resultEl.textContent = "—";
      messageEl.textContent = volumeResult.message;
      return;
    }
    if (volumeResult.value === 0){
      const message = "Hopper volume must be greater than 0.";
      volumeInput.setCustomValidity(message);
      volumeInput.setAttribute("aria-invalid", "true");
      volumeInput.title = message;
      resultEl.textContent = "—";
      messageEl.textContent = message;
      return;
    }

    const useDirectBulkDensity = bulkInput.value.trim() !== "";
    let bulkDensity;
    let densityMessage;
    if (useDirectBulkDensity){
      const result = validation.validateNumber(bulkInput.value, { min: 0, label: "Resin bulk density" });
      if (!result.valid || result.value === 0){
        const message = result.valid ? "Resin bulk density must be greater than 0." : result.message;
        bulkInput.setCustomValidity(message);
        bulkInput.setAttribute("aria-invalid", "true");
        bulkInput.title = message;
        resultEl.textContent = "—";
        messageEl.textContent = message;
        return;
      }
      bulkDensity = result.value;
      densityMessage = `Using entered bulk density: ${bulkDensity.toLocaleString([], { maximumFractionDigits: 2 })} lb/ft³.`;
    } else {
      if (polymerInput.value.trim() === ""){
        resultEl.textContent = "—";
        messageEl.textContent = "Enter resin bulk density or polymer density.";
        return;
      }
      const polymerResult = validation.validateNumber(
        polymerInput.value,
        { min: 0, label: "Polymer density" }
      );
      const packingResult = validation.validateNumber(
        packingInput.value,
        { min: 0.58, max: 0.68, label: "Packing factor" }
      );
      for (const [input,result] of [[polymerInput,polymerResult], [packingInput,packingResult]]){
        if (!result.valid){
          input.setCustomValidity(result.message);
          input.setAttribute("aria-invalid", "true");
          input.title = result.message;
          resultEl.textContent = "—";
          messageEl.textContent = result.message;
          return;
        }
      }
      if (polymerResult.value === 0){
        const message = "Polymer density must be greater than 0.";
        polymerInput.setCustomValidity(message);
        polymerInput.setAttribute("aria-invalid", "true");
        polymerInput.title = message;
        resultEl.textContent = "—";
        messageEl.textContent = message;
        return;
      }
      bulkDensity = calculators.estimateBulkDensity(polymerResult.value, packingResult.value, 62.428);
      densityMessage = `Estimated bulk density: ${bulkDensity.toLocaleString([], { maximumFractionDigits: 2 })} lb/ft³.`;
    }

    const hopperVolumeWeight = calculators.calculateHopperVolumeWeight(volumeResult.value, bulkDensity);
    resultEl.textContent = `${Math.round(hopperVolumeWeight).toLocaleString()} lb`;
    messageEl.textContent = densityMessage;
  }

  let resinLookupMatches = [];
  let resinLookupActiveIndex = -1;

  function hideResinLookupSuggestions(){
    const input = $("resinLookupInput");
    const suggestions = $("resinLookupSuggestions");
    if (suggestions) suggestions.hidden = true;
    if (input){
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    resinLookupMatches = [];
    resinLookupActiveIndex = -1;
  }

  function positionResinLookupSuggestions(){
    const input = $("resinLookupInput");
    const suggestions = $("resinLookupSuggestions");
    if (!input || !suggestions || suggestions.hidden) return;

    const rect = input.getBoundingClientRect();
    const edgeGap = 8;
    const popupGap = 4;
    const width = Math.min(rect.width, window.innerWidth - edgeGap * 2);
    const left = Math.max(edgeGap, Math.min(rect.left, window.innerWidth - width - edgeGap));
    const spaceBelow = window.innerHeight - rect.bottom - popupGap - edgeGap;
    const spaceAbove = rect.top - popupGap - edgeGap;
    const openBelow = spaceBelow >= 160 || spaceBelow >= spaceAbove;
    const availableHeight = Math.max(96, Math.min(240, openBelow ? spaceBelow : spaceAbove));

    suggestions.style.left = `${left}px`;
    suggestions.style.width = `${width}px`;
    suggestions.style.maxHeight = `${availableHeight}px`;
    if (openBelow){
      suggestions.style.top = `${rect.bottom + popupGap}px`;
      suggestions.style.bottom = "auto";
    } else {
      suggestions.style.top = "auto";
      suggestions.style.bottom = `${window.innerHeight - rect.top + popupGap}px`;
    }
  }

  function renderResinLookupResult(resin){
    const densityEl = $("resinLookupDensity");
    const bulkDensityEl = $("resinLookupBulkDensity");
    if (!densityEl || !bulkDensityEl || !resinLookup) return;
    const result = resinLookup.formatResinResult(resin);
    densityEl.value = result.density;
    bulkDensityEl.value = result.bulkDensity;
    densityEl.classList.remove("copied");
    bulkDensityEl.classList.remove("copied");
    const copyButton = $("copyResinDensity");
    if (copyButton) copyButton.disabled = result.density === "Unknown";
    const copyBulkButton = $("copyResinBulkDensity");
    if (copyBulkButton) copyBulkButton.disabled = result.bulkDensity === "Unknown";
    const copyStatus = $("resinLookupCopyStatus");
    if (copyStatus) copyStatus.textContent = "";
  }

  async function copyResinLookupDensity(){
    const densityEl = $("resinLookupDensity");
    const copyStatus = $("resinLookupCopyStatus");
    if (!densityEl || !copyStatus) return;
    if (densityEl.value === "Unknown"){
      copyStatus.textContent = "No density is available to copy.";
      return;
    }

    const numericDensity = densityEl.value.replace(/\s*g\/cm³$/, "");
    const copied = await copyTextToClipboard(numericDensity);
    copyStatus.textContent = copied
      ? `Copied ${numericDensity} to the clipboard.`
      : "Could not copy the density to the clipboard.";
    densityEl.classList.toggle("copied", copied);
    if (copied) setTimeout(()=>densityEl.classList.remove("copied"), 1200);
  }

  async function copyResinLookupBulkDensity(){
    const bulkDensityEl = $("resinLookupBulkDensity");
    const copyStatus = $("resinLookupCopyStatus");
    if (!bulkDensityEl || !copyStatus) return;
    if (bulkDensityEl.value === "Unknown"){
      copyStatus.textContent = "No bulk density is available to copy.";
      return;
    }

    const numericBulkDensity = bulkDensityEl.value.replace(/\s*lb\/ft³$/, "");
    const copied = await copyTextToClipboard(numericBulkDensity);
    copyStatus.textContent = copied
      ? `Copied ${numericBulkDensity} to the clipboard.`
      : "Could not copy the bulk density to the clipboard.";
    bulkDensityEl.classList.toggle("copied", copied);
    if (copied) setTimeout(()=>bulkDensityEl.classList.remove("copied"), 1200);
  }

  function selectResinLookupMatch(resin){
    const input = $("resinLookupInput");
    if (!input) return;
    input.value = resin.resin_code;
    renderResinLookupResult(resin);
    hideResinLookupSuggestions();
    input.focus();
  }

  function setActiveResinLookupMatch(index){
    const input = $("resinLookupInput");
    const suggestions = $("resinLookupSuggestions");
    if (!input || !suggestions || !resinLookupMatches.length) return;
    resinLookupActiveIndex = (index + resinLookupMatches.length) % resinLookupMatches.length;
    [...suggestions.children].forEach((option, optionIndex)=>{
      const active = optionIndex === resinLookupActiveIndex;
      option.classList.toggle("active", active);
      option.setAttribute("aria-selected", String(active));
    });
    const activeOption = suggestions.children[resinLookupActiveIndex];
    input.setAttribute("aria-activedescendant", activeOption.id);
    activeOption.scrollIntoView({ block: "nearest" });
  }

  function updateResinLookup(){
    const input = $("resinLookupInput");
    const suggestions = $("resinLookupSuggestions");
    if (!input || !suggestions || !resinLookup) return;

    if (suggestions.parentElement !== document.body) document.body.appendChild(suggestions);
    const exact = resinLookup.findExactResin(input.value, resinCatalogRecords);
    renderResinLookupResult(exact);
    resinLookupMatches = resinLookup.findResinSuggestions(input.value, 20, resinCatalogRecords);
    resinLookupActiveIndex = -1;
    suggestions.replaceChildren();

    if (!input.value.trim() || !resinLookupMatches.length){
      hideResinLookupSuggestions();
      return;
    }

    resinLookupMatches.forEach((resin, index)=>{
      const option = document.createElement("button");
      option.id = `resinLookupOption${index}`;
      option.type = "button";
      option.className = "resinLookupOption";
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");

      const code = document.createElement("span");
      code.className = "resinLookupOptionCode";
      code.textContent = resin.resin_code;
      option.append(code);
      option.addEventListener("pointerdown", event=>event.preventDefault());
      option.addEventListener("click", ()=>selectResinLookupMatch(resin));
      suggestions.appendChild(option);
    });

    suggestions.hidden = false;
    input.setAttribute("aria-expanded", "true");
    positionResinLookupSuggestions();
  }

  function lineSyncErrorMessage(error){
    const raw = String(error?.message || error || "RT Sync request failed.");
    const known = {
      transfer_ownership_before_leaving: "Transfer ownership to another linked device before leaving RT Sync.",
      revision_conflict: "The shared line changed on another device. Retry to load the current version.",
      owner_access_required: "Only the line owner can do that.",
      workspace_access_denied: "This device no longer has access to that line.",
      invalid_saved_setup_input: "That saved setting could not be synchronized.",
      active_job_must_be_an_object: "The current job is not valid for synchronization."
    };
    const key = Object.keys(known).find(item=>raw.includes(item));
    return key ? known[key] : raw;
  }

  function updateLineSyncJoinAvailability(syncState = lineSync?.getState?.() || {}){
    const join = $("lineSyncJoinBtn");
    const code = $("lineSyncJoinCode")?.value || "";
    if (join) join.disabled = lineSyncActionInFlight || !syncState.available || !/^[A-Z0-9]{4}$/.test(code.trim());
  }

  // Which RT Sync actions are available right now, in one place both the
  // panel render and setLineSyncActionBusy call.
  //
  // These five buttons used to be assigned only during the panel render,
  // which reads lineSyncActionInFlight but is driven by sync state changes,
  // not by the flag itself. An action that started and finished without any
  // intervening state change - Generate Link Code on a line that is already
  // up to date is the everyday case - flipped the flag true, got rendered
  // once while it was true, then cleared the flag with no render left to
  // undo the disable. The panel sat there reading "Synced" with its own
  // controls dead until something unrelated happened to re-render it.
  // Refresh/Join escaped this only because setLineSyncActionBusy happened to
  // re-enable those two directly.
  function applyLineSyncActionAvailability(syncState = lineSync?.getState?.() || {}){
    const selected = syncState.selectedWorkspace;
    const connected = !!syncState.connected;
    ["lineSyncGenerateCodeBtn", "lineSyncCopyCodeBtn"].forEach(id=>{
      if ($(id)) $(id).disabled = lineSyncActionInFlight || !selected || !connected;
    });
    ["lineSyncRetryBtn", "lineSyncRetryMobileBtn", "lineSyncRefreshStatusBtn"].forEach(id=>{
      if ($(id)) $(id).disabled = lineSyncActionInFlight;
    });
    const statusRefresh = $("lineSyncRefreshStatusBtn");
    if (statusRefresh){
      // Nothing to refresh without a selected line, so the control is absent
      // rather than present-but-dead. The attribute is what hides it - the
      // global [hidden]{display:none!important} outranks the desktop
      // display:grid, so a class alone would not do it.
      statusRefresh.hidden = !syncState.selectedWorkspaceId;
      statusRefresh.dataset.busy = String(lineSyncActionInFlight && lineSyncBusyAction === "refresh");
    }
    const isWorkspaceOwner = (selected?.membership?.role || "") === "owner";
    if ($("lineSyncLeaveBtn")) $("lineSyncLeaveBtn").disabled = lineSyncActionInFlight || !selected || !syncState.available || isWorkspaceOwner;
    updateLineSyncJoinAvailability(syncState);
  }

  function setLineSyncActionBusy(busy, action = ""){
    lineSyncActionInFlight = busy;
    lineSyncBusyAction = busy ? action : "";
    const panel = document.querySelector(".lineSyncPanel");
    panel?.classList.toggle("syncActionBusy", busy);
    panel?.setAttribute("aria-busy", String(busy));
    const refreshLabel = $("lineSyncRetryMobileLabel");
    if (refreshLabel) refreshLabel.textContent = busy && action === "refresh" ? "Refreshing…" : "Refresh now";
    const join = $("lineSyncJoinBtn");
    if (join) join.textContent = busy && action === "join" ? "Joining…" : "Join RT Sync";
    applyLineSyncActionAvailability();
    // Station reads busy from the connection descriptor to hold its own
    // controls while an action runs; the flag changes here and nowhere else.
    stationConnectionHandle?.publish();
  }

  function formatLineSyncTimestamp(value){
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const today = new Date();
    const sameDate = date.toDateString() === today.toDateString();
    const time = date.toLocaleTimeString([], state.timeFormat === "24"
      ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
      : { hour: "numeric", minute: "2-digit", hour12: true });
    return sameDate ? time : `${date.toLocaleDateString([], { month:"short", day:"numeric" })}, ${time}`;
  }

  function normalizedRtSyncLinkCode(value){
    const code = String(value || "").trim().toUpperCase();
    return /^[A-Z0-9]{4}$/.test(code) ? code : "";
  }

  function rtSyncLinkUrl(code){
    code = normalizedRtSyncLinkCode(code);
    if (!code) return "";
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("rtSyncCode", code);
    // A browser that scans the QR opens Slate, a phone's included; the
    // Android app reads only the code from the link (openRtSyncJoinFromUrl).
    url.searchParams.set("view", "slate");
    return url.toString();
  }

  function clearRtSyncLinkCodeFromUrl(){
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("rtSyncCode")) return;
    url.searchParams.delete("rtSyncCode");
    window.history.replaceState(window.history.state, document.title, `${url.pathname}${url.search}${url.hash}`);
  }

  // The one QR drawing in the application: the join link for a code, as an
  // SVG string, or "" when it cannot be drawn. Both the RT Sync panel and
  // the Station line console draw from here, so there is one link format
  // and one set of drawing options.
  async function linkCodeQrSvg(code){
    const url = rtSyncLinkUrl(code);
    if (!url) return "";
    try{
      const svg = await window.QRCode?.toString?.(url, {
        type: "svg", errorCorrectionLevel: "M", margin: 4,
        color: { dark: "#111111", light: "#ffffff" }
      });
      return typeof svg === "string" ? svg : "";
    }catch{ return ""; }
  }

  async function renderLinkCodeQr(code){
    const host = $("lineSyncQrCode");
    if (!host || !code || code === lastRenderedLinkCodeQr) return;
    lastRenderedLinkCodeQr = code;
    const svg = await linkCodeQrSvg(code);
    if (code !== lastRenderedLinkCodeQr) return;
    if (svg) host.innerHTML = svg;
    else {
      lastRenderedLinkCodeQr = "";
      host.replaceChildren();
    }
  }

  function renderMobileLineSyncStatus(syncState, override = null){
    const host = $("mobileLineSyncStatus");
    if (!host) return;
    const status = override?.status || syncState.status || "Local only";
    const connected = !!syncState.connected;
    const pending = Number(syncState.pendingCount || 0);
    const message = override?.message || syncState.message || "";
    const lastSync = formatLineSyncTimestamp(syncState.lastSyncAt);
    let state = "local-only";
    let title = "Not connected";
    let detail = "This device is using local data only.";
    let eventNote = "";
    let last = lastSync ? `Last connected sync: ${lastSync}` : "No sync history";
    let pendingText = pending ? "Local changes are not syncing" : "No pending local changes";

    if (status === "Error"){
      state = "error";
      title = "Error";
      detail = message || "RT Sync needs attention.";
      pendingText = pending ? `${pending} pending change${pending === 1 ? "" : "s"}` : "No pending changes";
    } else if (connected && status === "Synced" && !pending){
      state = "synced";
      title = "Synced";
      detail = "Saved line settings are synced";
      last = lastSync ? `Last sync ${lastSync}` : "No sync recorded yet";
      pendingText = "No pending changes";
    } else if (connected && status === "Syncing"){
      state = "connecting";
      title = "Refreshing";
      detail = message || "Checking saved line settings…";
      last = lastSync ? `Last sync ${lastSync}` : "No sync recorded yet";
      pendingText = pending ? `${pending} pending change${pending === 1 ? "" : "s"}` : "No pending changes";
    } else if (connected && status === "Pending"){
      state = "pending";
      title = "Pending changes";
      detail = message || "Local changes are waiting to sync.";
      last = lastSync ? `Last sync ${lastSync}` : "No sync recorded yet";
      pendingText = `${pending || 1} pending change${pending === 1 ? "" : "s"}`;
    } else if (connected && status === "Offline"){
      state = "offline";
      title = "Offline";
      detail = message || "RT Sync will resume when this device reconnects.";
      last = lastSync ? `Last sync ${lastSync}` : "No sync recorded yet";
      pendingText = pending ? `${pending} pending change${pending === 1 ? "" : "s"}` : "No pending changes";
    } else if (connected && status === "Conflict"){
      state = "conflict";
      title = "Sync conflict";
      detail = message || "Shared changes need attention.";
      last = lastSync ? `Last sync ${lastSync}` : "No sync recorded yet";
      pendingText = pending ? `${pending} pending change${pending === 1 ? "" : "s"}` : "No pending changes";
    } else if (/left RT Sync/i.test(message)){
      eventNote = "Local Resin.Tools data was preserved.";
    }

    host.dataset.state = state;
    $("mobileLineSyncState").textContent = title;
    $("mobileLineSyncDetail").textContent = detail;
    const event = $("mobileLineSyncEvent");
    if (event){ event.hidden = !eventNote; event.textContent = eventNote; }
    $("mobileLineSyncLastSync").textContent = last;
    $("mobileLineSyncPending").textContent = pendingText;
  }

  async function runLineSyncAction(action, actionName = ""){
    if (lineSyncActionInFlight) return;
    setLineSyncActionBusy(true, actionName);
    lastLineSyncErrorMessage = "";
    try{ await action(); return true; }
    catch(error){
      const message = lineSyncErrorMessage(error);
      lastLineSyncErrorMessage = message;
      const target = $("lineSyncMessage");
      if (target) target.textContent = message;
      renderMobileLineSyncStatus(lineSync?.getState?.() || {}, { status:"Error", message });
      showStorageWarning(`RT Sync: ${message}`);
      return false;
    } finally {
      setLineSyncActionBusy(false);
    }
  }

  const ACTIVE_JOB_PENDING_LABELS = {
    edit: "Production changes",
    "apply-recipe-scan": "Recipe scan applied",
    "load-current-recipe": "Current Recipe copied to Next",
    "load-next-recipe": "Next Recipe loaded",
    "hopper-naming": "Hopper naming changed",
    "line-type": "Line type changed",
    "load-imported-setup": "Imported setup loaded",
    "load-saved-setup": "Saved setup loaded",
    "load-workspace-configuration": "Shared recipe/weights loaded",
    "pump-off": "Pump-off state changed",
    "rearrange-hoppers": "Hoppers rearranged",
    "recipe-clear": "Recipe cleared",
    "reset-all": "Everything reset",
    "reset-tracking": "Tracking reset",
    tracking: "Tracking changed"
  };
  const SETUP_ACTION_LABELS = { create: "Saved setup created", update: "Saved setup updated", rename: "Saved setup renamed", delete: "Saved setup deleted" };

  function renderPendingList(items){
    const host = $("lineSyncPendingList");
    if (!host) return;
    host.replaceChildren();
    host.hidden = !items?.length;
    if (!items?.length) return;
    items.forEach(item=>{
      const li = document.createElement("li");
      const line = item.type === "active-job"
        ? (ACTIVE_JOB_PENDING_LABELS[item.kind] || item.kind)
        : `${SETUP_ACTION_LABELS[item.action] || item.action}${item.name ? ` “${item.name}”` : ""}`;
      const where = item.workspaceName || "an unknown line (you may have left it)";
      const when = item.createdAt ? new Date(item.createdAt).toLocaleString() : "";
      const text = document.createElement("span");
      text.textContent = `${line} — ${where}${when ? ` · ${when}` : ""}`;
      const discard = document.createElement("button");
      discard.type = "button";
      discard.className = "danger lineSyncPendingDiscardBtn";
      discard.textContent = "Discard";
      discard.setAttribute("aria-label", `Discard unsynced change: ${line} — ${where}`);
      discard.addEventListener("click", ()=>{
        if (!confirm(`Permanently discard this unsynced change?\n\n${line} — ${where}\n\nThis cannot be undone - the change will not be applied anywhere.`)) return;
        lineSync?.discardPendingItem(item);
      });
      li.append(text, discard);
      host.append(li);
    });
  }

  function renderDesktopLineSyncDevices(syncState){
    const host = $("desktopLineSyncDevicesList");
    if (!host) return;
    host.replaceChildren();
    const members = Array.isArray(syncState.members) ? syncState.members : [];
    if (!members.length){
      const empty = document.createElement("p");
      empty.className = "muted lineSyncDevicesEmpty";
      empty.textContent = "No connected device details are available yet.";
      host.append(empty);
      return;
    }
    members.forEach(member=>{
      const row = document.createElement("div");
      row.className = "lineSyncDevice";
      const name = document.createElement("strong");
      name.textContent = member.device_label || "Unnamed device";
      const details = document.createElement("span");
      details.className = "muted";
      const facts = [];
      if (member.device_id && member.device_id === syncState.deviceId) facts.push("This device");
      if (member.last_seen_at){
        const lastSeen = formatLineSyncTimestamp(member.last_seen_at);
        if (lastSeen) facts.push(`Last seen ${lastSeen}`);
      }
      details.textContent = facts.join(" · ") || "Connected device";
      row.append(name, details);
      host.append(row);
    });
  }

  function renderDesktopLineSyncSetup(syncState, status){
    const selected = syncState.selectedWorkspace;
    const setup = $("desktopLineSyncSetup");
    const selection = $("desktopLineSyncSetupSelection");
    const select = $("desktopLineSyncWorkspaceSelect");
    const detail = $("desktopLineSyncSetupDetail");
    const button = $("desktopLineSyncSetupBtn");
    const adminRequired = status === "Error" && /access|revoked|deleted|no longer/i.test(syncState.message || "");
    if (!setup || !selection || !select || !detail || !button) return;
    const previous = select.value;
    select.replaceChildren();
    if (syncState.workspaces.length){
      syncState.workspaces.forEach(workspace=>select.add(new Option(workspace.name, workspace.id)));
    } else {
      select.add(new Option("No production lines available", ""));
    }
    select.value = syncState.selectedWorkspaceId || (syncState.workspaces.some(item=>item.id === previous) ? previous : "");
    // A cached selected line is enough to offer a targeted reconnect, but it
    // is not enough to show the connected dashboard. That dashboard appears
    // only once this desktop is actively connected again.
    setup.hidden = !!selected && !!syncState.connected && !adminRequired;
    if (setup.hidden) return;
    if (adminRequired){
      detail.textContent = "This line is no longer available to this desktop. Ask an administrator to restore access.";
      selection.hidden = true;
      button.hidden = true;
      return;
    }
    button.hidden = false;
    if (selected){
      detail.textContent = `Reconnect this desktop to ${selected.name}?`;
      selection.hidden = true;
      button.textContent = `Reconnect to ${selected.name}`;
    } else {
      detail.textContent = "Connect this computer to its production line to restore shared line data.";
      button.textContent = selection.hidden ? "Connect This Desktop" : "Connect to Selected Line";
      if (!syncState.workspaces.length){
        detail.textContent = "Connect this computer to its production line to restore shared line data.";
        button.disabled = !selection.hidden;
      } else {
        button.disabled = false;
      }
    }
  }

  function renderLineSync(syncState){
    const top = $("lineSyncTopStatus");
    const summary = $("lineSyncSummaryStatus");
    const status = syncState.status || "Local only";
    const stateName = status.toLowerCase().replace(/\s+/g, "-");
    if (top){ top.textContent = syncState.pendingCount ? `${status} (${syncState.pendingCount})` : status; top.dataset.state = stateName; }
    if (summary){ summary.textContent = status; summary.className = `pill ${status === "Synced" ? "badge-ok" : status === "Error" ? "badge-bad" : ""}`; }
    if ($("lineSyncMessage")) $("lineSyncMessage").textContent = syncState.message || "Local data remains available.";
    if ($("lineSyncLastSync")) $("lineSyncLastSync").textContent = syncState.lastSyncAt ? new Date(syncState.lastSyncAt).toLocaleString() : "Never";
    if ($("lineSyncPendingCount")) $("lineSyncPendingCount").textContent = String(syncState.pendingCount || 0);
    const selected = syncState.selectedWorkspace;
    const connected = !!syncState.connected;
    const desktopName = $("desktopLineSyncName");
    const desktopState = $("desktopLineSyncState");
    if (desktopName) desktopName.textContent = selected?.name ? selected.name.toUpperCase() : "NO CONNECTED LINE";
    if (desktopState){
      desktopState.dataset.state = stateName;
      desktopState.textContent = `● ${status}`;
    }
    const adminRequired = status === "Error" && /access|revoked|deleted|no longer/i.test(syncState.message || "");
    // A desktop is connected only after the selected physical line has an
    // active RT Sync connection. Keeping a cached line name alone must never
    // reveal the connected dashboard underneath the recovery flow.
    const desktopConnected = !!selected && connected && !adminRequired;
    renderDesktopLineSyncSetup(syncState, status);
    const overview = $("desktopLineSyncOverview");
    if (overview) overview.hidden = !desktopConnected;
    const metrics = $("desktopLineSyncMetrics");
    if (metrics) metrics.hidden = !desktopConnected;
    const pendingList = $("lineSyncPendingList");
    if (pendingList && !desktopConnected) pendingList.hidden = true;
    const main = $("desktopLineSyncMain");
    if (main) main.hidden = !desktopConnected;
    const reconnect = $("desktopLineSyncReconnect");
    // The recovery card owns reconnection while the desktop is disconnected.
    // A connected line only gets this extra control for a real sync failure.
    if (reconnect) reconnect.hidden = !desktopConnected || !["Error", "Offline", "Conflict"].includes(status);
    renderDesktopLineSyncDevices(syncState);
    renderMobileLineSyncStatus(syncState);
    renderPendingList(syncState.pendingSummary);
    if (!desktopConnected) $("lineSyncPendingList")?.setAttribute("hidden", "");
    // cloud-sync already decides what condition it is in; the attention
    // center only reads that decision. oldestPendingAt lets it separate an
    // ordinary brief "Pending" upload from one that has visibly stalled.
    attentionFacts.sync = {
      enabled: !!syncState.enabled,
      connected: !!syncState.connected,
      status,
      pendingCount: syncState.pendingCount || 0,
      message: syncState.message || "",
      oldestPendingAt: (syncState.pendingSummary || [])
        .map(item=>item.createdAt)
        .filter(Boolean)
        .sort()[0] || ""
    };
    publishAttention();
    const navStatus = $("workspaceCloudSyncStatus");
    if (navStatus){
      navStatus.textContent = syncState.pendingCount ? `${status} · ${syncState.pendingCount} pending` : status;
      const navButton = navStatus.closest(".workspaceNavButton");
      const navState = status === "Synced" ? "ok" : ["Pending", "Offline", "Conflict"].includes(status) ? "warn" : status === "Error" ? "bad" : "neutral";
      navButton?.setAttribute("data-status", navState);
    }
    const mobileNavStatus = $("mobileWorkspaceSyncStatusText");
    if (mobileNavStatus){
      const mobileStatus = syncState.pendingCount ? `${status} · ${syncState.pendingCount} pending` : status;
      mobileNavStatus.textContent = `RT Sync is ${mobileStatus.toLowerCase()}`;
    }
    const workspaceIdentityName = $("workspaceIdentityName");
    if (workspaceIdentityName){
      workspaceIdentityName.textContent = syncState.selectedWorkspace?.name
        ? syncState.selectedWorkspace.name
        : "Connect";
    }

    const selector = $("lineSyncWorkspaceSelect");
    if (selector){
      const previous = selector.value;
      selector.replaceChildren();
      if (!syncState.workspaces.length){
        const option = new Option("No linked lines", "");
        selector.add(option);
      }else{
        syncState.workspaces.forEach(workspace=>selector.add(new Option(workspace.name, workspace.id)));
      }
      selector.value = syncState.selectedWorkspaceId || (syncState.workspaces.some(item=>item.id === previous) ? previous : "");
    }
    const labelInput = $("lineSyncDeviceLabel");
    if (labelInput && document.activeElement !== labelInput) labelInput.value = syncState.deviceLabel || "";
    const code = $("lineSyncGeneratedCode");
    if (code){
      code.textContent = syncState.generatedCode || "";
      code.title = syncState.generatedCodeExpiresAt ? `Expires ${new Date(syncState.generatedCodeExpiresAt).toLocaleTimeString()}` : "";
    }
    const hasGeneratedCode = !!syncState.generatedCode;
    if (code) code.hidden = !hasGeneratedCode;
    if ($("lineSyncCopyCodeBtn")) $("lineSyncCopyCodeBtn").hidden = !hasGeneratedCode;
    if ($("lineSyncQrCode")) $("lineSyncQrCode").hidden = !hasGeneratedCode;
    if ($("lineSyncGeneratedCodeHint")) $("lineSyncGeneratedCodeHint").hidden = !hasGeneratedCode;
    const generateCodeButton = $("lineSyncGenerateCodeBtn");
    if (generateCodeButton) generateCodeButton.textContent = hasGeneratedCode ? "Generate New Code" : "Generate Link Code";
    if (syncState.generatedCode) void renderLinkCodeQr(syncState.generatedCode);
    else {
      lastRenderedLinkCodeQr = "";
      $("lineSyncQrCode")?.replaceChildren();
    }

    syncDerivedHopperNaming(syncState);
    // Same workspace identity, same lifecycle: connection established,
    // startup from persisted membership, workspace switch, restored session,
    // or metadata that only arrives after the first render all reach this.
    syncDerivedLayerCount(syncState);
    applyLineSyncActionAvailability(syncState);
    const joinPanel = document.querySelector(".lineSyncJoin");
    if (joinPanel) joinPanel.classList.toggle("mobileJoinVisible", !selected);
    const syncPanel = document.querySelector(".lineSyncPanel");
    if (syncPanel){
      syncPanel.classList.toggle("mobileHasLine", !!selected);
      syncPanel.classList.toggle("mobileHasWorkspaces", syncState.workspaces.length > 0);
      syncPanel.classList.toggle("mobileConnected", connected);
      syncPanel.classList.toggle("desktopDisconnected", !desktopConnected);
    }
    const workspaceChanged = workspaceConfigurationWorkspaceId !== (syncState.selectedWorkspaceId || "");
    renderWorkspaceConfigurations(syncState);
    if (workspaceChanged && syncState.selectedWorkspaceId) void refreshWorkspaceConfigurations();

    // Native Timeline alarms are seeded by workspace id (see
    // syncNativeTimelineAlarms), so a workspace switch, leave, or a bare
    // disconnect (which leaves selectedWorkspaceId unchanged and only flips
    // `connected`) must all resync pending notifications - otherwise a
    // previous workspace's alarms could keep firing after leaving it.
    const connectedChanged = lastLineSyncConnectedState !== null && lastLineSyncConnectedState !== connected;
    lastLineSyncConnectedState = connected;
    if ((workspaceChanged || connectedChanged) && lastTimelineFlat){
      syncNativeTimelineAlarms(lastTimelineFlat, lastTimelineChangeoverDate);
    }
    // Station's line console: every RT Sync state change already arrives
    // here (cloud-sync's onStateChange), so this is the one place the
    // connection descriptor is announced. Last, after the derived layer
    // count and naming have been brought into line with the workspace.
    stationConnectionHandle?.publish();
    // And the saved recipes: which workspace's book Station shows follows
    // the selected workspace, which changes here and nowhere else.
    stationRecipesHandle?.publish();
    stationWeightProfilesHandle?.publish();
    // And whoever asked to be told the recovery descriptor may have moved
    // (PolynRtSyncBridge.onRecoveryDescriptorChange): readiness and the
    // device label are RT Sync state, and this is where it changes.
    for (const listener of recoveryDescriptorListeners){ try{ listener(); }catch(error){} }
  }

  function openRtSyncJoinFromUrl(urlValue = window.location.href, requireAppLinkOrigin = false){
    if (typeof window === "undefined") return;
    let sourceUrl;
    try{ sourceUrl = new URL(urlValue, window.location.href); }
    catch{ return; }
    // Native events are external input even though Android verified the host.
    // Accept only the exact HTTPS origin/path declared in the manifest. The
    // ordinary web path deliberately keeps its existing same-page behavior.
    if (requireAppLinkOrigin && (sourceUrl.protocol !== "https:" || sourceUrl.hostname !== "resin.tools" || sourceUrl.pathname !== "/")) return;
    const hasCodeParameter = sourceUrl.searchParams.has("rtSyncCode");
    const code = normalizedRtSyncLinkCode(sourceUrl.searchParams.get("rtSyncCode"));
    if (!code){
      if (hasCodeParameter){
        clearRtSyncLinkCodeFromUrl();
        if ($("lineSyncMessage")) $("lineSyncMessage").textContent = "That RT Sync link code is not valid. Enter a new code to join.";
      }
      return;
    }
    const dialog = $("lineSyncQrJoinDialog");
    if (pendingQrJoinCode === code && dialog?.open) return;
    pendingQrJoinCode = code;
    if (!dialog?.showModal){
      const input = $("lineSyncJoinCode");
      if (input) input.value = code;
      updateLineSyncJoinAvailability();
      return;
    }
    const details = $("lineSyncQrJoinDetails");
    const message = $("lineSyncQrJoinMessage");
    if (details) details.textContent = "Connect this device using this temporary link code?";
    if (message) message.textContent = "";
    dialog.returnValue = "";
    dialog.addEventListener("close", async ()=>{
      const joiningCode = pendingQrJoinCode;
      pendingQrJoinCode = "";
      if (dialog.returnValue !== "connect"){
        clearRtSyncLinkCodeFromUrl();
        return;
      }
      const joined = await runLineSyncAction(()=>lineSync.joinWorkspace(
        joiningCode, $("lineSyncDeviceLabel")?.value
      ), "join");
      clearRtSyncLinkCodeFromUrl();
      if (!joined){
        const input = $("lineSyncJoinCode");
        if (input) input.value = joiningCode;
        updateLineSyncJoinAvailability();
      }
    }, { once:true });
    try{ dialog.showModal(); }
    catch{ clearRtSyncLinkCodeFromUrl(); }
  }

  function queueOrOpenNativeRtSyncUrl(url){
    if (!url) return;
    if (!rtSyncLinkHandlingReady){
      queuedNativeRtSyncUrls.push(url);
      return;
    }
    openRtSyncJoinFromUrl(url, true);
  }

  function installNativeRtSyncAppLinkHandling(){
    const Capacitor = window.Capacitor;
    if (!Capacitor?.isNativePlatform?.()) return;
    const nativeApp = Capacitor.Plugins?.App;
    if (!nativeApp) return;
    nativeApp.addListener?.("appUrlOpen", event=>queueOrOpenNativeRtSyncUrl(event?.url));
    const launchUrlRequest = nativeApp.getLaunchUrl?.();
    if (launchUrlRequest?.then) void launchUrlRequest.then(result=>queueOrOpenNativeRtSyncUrl(result?.url));
  }

  function resolveLineSyncConflict(conflict){
    // A console on screen (Station, Slate) answers the question in its
    // own dialog when it has registered to; the floor UI's <dialog> is
    // the fallback, hidden behind that console.
    const asked = stationConnection?.ask?.("conflict", { localRevision: conflict?.localRevision, remoteRevision: conflict?.remoteRevision });
    if (asked) return asked;
    const dialog = $("lineSyncConflictDialog");
    // Nothing to ask with. "cancel" pauses synchronization and leaves the
    // queued change on the device; answering "remote" here instead would
    // discard the operator's work without anyone being shown the choice,
    // and - because a discard is not a pause - leave the same conflict free
    // to regenerate immediately.
    if (!dialog?.showModal) return Promise.resolve("cancel");
    // showModal() throws InvalidStateError when the dialog is already open.
    // Thrown inside the Promise executor below that becomes a rejection,
    // which surfaces in flushActiveJob's catch as an ordinary upload
    // failure - so the change stays queued and retries straight back into
    // the conflict it could not display. Pause instead.
    if (dialog.open) return Promise.resolve("cancel");
    const detail = $("lineSyncConflictDetails");
    if (detail) detail.textContent = `This device started from revision ${conflict.localRevision}; the shared line is now revision ${conflict.remoteRevision}.`;
    // A returnValue left over from a previous conflict outlives its dialog.
    // Without this, dismissing the next one with Escape (which sets no
    // returnValue) would silently repeat the earlier answer.
    dialog.returnValue = "";
    return new Promise(resolve=>{
      const finish = ()=>resolve(dialog.returnValue === "local" || dialog.returnValue === "remote" ? dialog.returnValue : "cancel");
      dialog.addEventListener("close", finish, { once: true });
      try{
        dialog.showModal();
      }catch{
        dialog.removeEventListener("close", finish);
        resolve("cancel");
      }
    });
  }

  function replaceSavedConfigsFromSync(configs){
    if (!writeConfigs(configs)) showStorageWarning("Synced Line Settings could not be saved locally.");
    refreshConfigDropdown();
  }

  /* The Station command executor: the application's side of
   * station-command-bridge.js.
   *
   * WHAT IT IS
   *
   * An adapter. Station asks for a change through the command bridge; this
   * carries the request into the SAME mutation paths the Recipe grid and the
   * Hookups board use, and reports back through the contract's result
   * shapes. There is no second recipe model, no second history, no second
   * save path: every mutating command ends in the tail applyRecipeEditSnapshot
   * already ends in - renderSplitsArea (the grid may be showing the document
   * that moved), validateAndCompute (the canonical recompute: hookup labels
   * reconciled, RT Sync notified, session saved), then saveSession whose
   * result is what `persisted` reports - and records into the same
   * recipeEditHistory the grid's Undo reads.
   *
   * WHAT REACHES IT
   *
   * Only requests the contract has normalized: the bridge validates the
   * shape (recipe named, index 0..5, percentage 0..100, resin trimmed and
   * bounded, source through hookup-sources' own rule) before calling
   * execute(). What is checked HERE is what only live state can answer:
   * the layer exists, the hopper exists on that layer, the
   * blend would still total, the hopper has a resin to label, the hopper
   * has something to move. All of it before any assignment, so a failure
   * leaves state byte-identical, with no history entry and no save.
   *
   * ADDRESSING
   *
   * Every command names its recipe. "current" is state.layers; "next" is
   * the working plan through recipeLayersForPage() - the same explicit
   * addressing the history helpers take - never the tab the hidden grid
   * happens to show. Addressing Next materializes the working copy, as
   * visiting the Next tab does; a command that then changes nothing puts
   * it back, so a no-op cannot turn "no plan" into an empty plan on the
   * next save.
   *
   * WHAT IT REFUSES
   *
   *   rearranging  hopper-rearrangement mode holds a baseline and applies
   *                moves without sync until Done; a write underneath it
   *                would corrupt that baseline.
   *   busy         a remote active job is being applied (cloud-sync
   *                suppresses outgoing writes while it is), so a write now
   *                would change this device without telling the others.
   *
   * Nothing thrown crosses the bridge: the bridge converts a throw to an
   * `internal` result, and execute() does the same itself.
   */
  function createStationCommandExecutor(){
    const contract = stationCommandContract;
    const H = ()=>window.PolynHookupSources || null;

    function refusal(){
      if (hopperRearrangement?.active) return contract.failure("rearranging");
      if (lineSync?.getState?.()?.isApplyingRemote) return contract.failure("busy");
      return null;
    }

    /* The layers a recipe addresses, and a way to undo the one side effect
     * of looking: Next's working copy is created on first use. */
    function resolveLayers(page){
      const materialized = page === "next" && !nextRecipeWorking;
      const layers = recipeLayersForPage(page);
      return {
        layers,
        release(){ if (materialized) nextRecipeWorking = null; }
      };
    }

    function locate(page, layerName, index){
      const resolved = resolveLayers(page);
      const layer = resolved.layers.find(L=>L.name === layerName) || null;
      if (!layer){
        resolved.release();
        return { failure: contract.failure("unknown_layer", { message: `Layer ${layerName} is not part of the ${page} recipe.` }) };
      }
      const hopper = index === undefined ? null : (layer.hoppers[index] || null);
      if (index !== undefined && !hopper){
        resolved.release();
        return { failure: contract.failure("unknown_hopper", { field: "index", message: `Layer ${layerName} has no hopper ${index + 1}.` }) };
      }
      return { layers: resolved.layers, layer, hopper, release: resolved.release };
    }

    /* The tail. `grid` is false for a source edit, which the Hookups board
     * commits without rebuilding the recipe grid - and which then redraws
     * the board itself (`hookups`), as the board's own field does. A
     * pump-off commit sets both false: the grid does not show pump state,
     * and the Timeline rows that do are redrawn by validateAndCompute. A
     * future case passing grid:false must say whether it wants the board
     * redrawn; the default follows the source edit's need, not its own. */
    function commit({ sync = true, immediate = false, kind = "edit", grid = true, hookups = !grid } = {}){
      if (grid) renderSplitsArea();
      validateAndCompute({ sync, immediate, kind });
      const persisted = saveSession();
      if (hookups) renderTimelineHookups({ force: true });
      return persisted;
    }

    /* The result Station reads: the revision the tail produced and the
     * frozen snapshot at it - the same object the bridge's next notification
     * carries, so what the command returns and what Station is told agree. */
    function done(changed, persisted){
      return contract.success({
        changed,
        revision: stationBridge ? stationBridge.getRevision() : null,
        persisted: !!persisted,
        snapshot: stationBridge ? stationBridge.getSnapshot() : null
      });
    }
    // A valid command that changes nothing: no mutation, no history, no
    // save, no publish - and so nothing persisted.
    function unchanged(){ return done(false, false); }

    /* Whether a geometry stated as `dimension` is the connected line's
     * measure. Null when it is; a failure that says which measure the
     * line uses, or that no line is identified, when it is not. */
    function geometryRefusal(dimension){
      const mode = currentSmartHopperGeometryMode();
      if (mode === null) {
        return contract.failure("bad_argument", { field: "dimension", message: "Connect this desktop to an identified line to set hopper geometry." });
      }
      const wanted = dimension === "volume" ? "volume" : "cylindrical";
      if (wanted !== mode) {
        return contract.failure("bad_argument", { field: "dimension", message: mode === "volume"
          ? "This line measures its hoppers by usable volume (gallons), not height."
          : "This line measures its hoppers by usable height (inches), not volume." });
      }
      return null;
    }

    const commands = {
      /* The grid's resin field: hopper.resinName = normName(value), then
       * validateAndCompute({ sync:true }) and saveSession. The grid records
       * history when the field is left; here one entry per command. */
      setHopperResin(args){
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        const resin = normName(args.resin);
        if (normName(at.hopper.resinName) === resin){ at.release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        at.hopper.resinName = resin;
        const persisted = commit({ sync: true });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The grid's percentage field, H1's included: balanced with the same
       * validation.balanceHopperBlend the field uses - the difference comes
       * out of (or goes to) the hopper holding the most - then the blends
       * are set and recomputeAutoH1 keeps the layer at 100. */
      setHopperBlend(args){
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        if (clampNum(at.hopper.pct) === args.pct){ at.release(); return unchanged(); }
        const balance = validation.balanceHopperBlend(at.layer.hoppers, args.index, args.pct);
        if (!balance.valid){
          at.release();
          return contract.failure("blend_total", { total: balance.total, message: balance.message });
        }
        const before = snapshotRecipeEdit(args.recipe);
        balance.changed.forEach(i=>{ at.layer.hoppers[i].pct = balance.pcts[i]; });
        recomputeAutoH1(at.layer);
        const persisted = commit({ sync: true });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The layer header's percentage field: L.layerPct = value (0..100;
       * whether the layers total 100 is an attention fact, not a block).
       * On the compact phone layout the first layer's share is derived
       * from the others, exactly as H1 is; that rule is honoured here so a
       * command cannot set what the phone's field would not let anyone
       * type. */
      setLayerShare(args){
        const at = locate(args.recipe, args.layer);
        if (at.failure) return at.failure;
        const autoFirst = autoFirstLayerPctActive() && at.layers.length > 1;
        if (autoFirst && at.layers[0] === at.layer){
          at.release();
          return contract.failure("h1_derived", { message: "The first layer's share is calculated from the other layers." });
        }
        if (clampNum(at.layer.layerPct) === args.pct){ at.release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        at.layer.layerPct = args.pct;
        if (autoFirst) recomputeAutoFirstLayerPct(at.layers);
        const persisted = commit({ sync: true });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The cell's × button, exactly: resin cleared; percentage zeroed and
       * given to the hopper holding the most, unless this IS H1 (which
       * keeps its share, waiting for the next hopper that needs it);
       * tracking switched off - the grid unlinks a cleared hopper so it
       * does not sit on the Timeline showing missing data; synced at once
       * as "recipe-clear"; history recorded after the save, as there. */
      clearHopper(args){
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        const hopper = at.hopper;
        const alreadyClear = !normName(hopper.resinName) && !hopper.track && (args.index === 0 || clampNum(hopper.pct) === 0);
        if (alreadyClear){ at.release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        hopper.resinName = "";
        if (args.index > 0){
          hopper.pct = 0;
          rebalanceLayer(at.layer, [args.index]);
        }
        hopper.track = false;
        const persisted = commit({ sync: true, immediate: true, kind: "recipe-clear" });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The Hookups board's field, for one position: applyGroup with the
       * hopper's resin (the label is resin-guarded), a change synced as
       * "hookup-edit", no history entry - sources are operational job
       * state, not recipe state, and the board records none either. */
      setSource(args){
        const hookups = H();
        if (!hookups) return contract.failure("internal", { message: "Hookup sources are not available." });
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        const resin = normName(at.hopper.resinName);
        if (!resin){ at.release(); return contract.failure("no_resin"); }
        const key = hookups.positionKey(at.layer.name, args.index);
        const store = hookups.normalizeStore(state.hookupSources);
        if (hookups.sourceForPosition(store[args.recipe], key, resin) === args.source){ at.release(); return unchanged(); }
        state.hookupSources = hookups.applyGroup(state.hookupSources, args.recipe, [key], resin, args.source);
        const persisted = commit({ sync: true, kind: "hookup-edit", grid: false });
        return done(true, persisted);
      },

      /* Rearrange mode's one move, done and finished in one command:
       * PolynHopperRearrangement.move carries the assignment (resin and
       * share - never the weight, tracking or pump-off, which belong to the
       * physical hopper) from one position to another, swapping back
       * whatever the destination held, across layers if the two positions
       * are on different layers, re-deriving every H1 and refusing a
       * blend that would not total; then the same tail as Done - synced
       * at once as "rearrange-hoppers", and one history entry for the
       * move, as Done records one for a whole rearrangement. Sources are
       * not moved: the tail's reconciliation drops a label whose resin
       * left its position, as it does for a grid rearrangement. The
       * module's own refusals, in its own order: the same position twice
       * is "no_change" and a no-op here; a position with nothing in it is
       * empty_hopper; a result that would not validate is blend_total,
       * the one way a valid recipe's move can fail. None of them touches
       * the layers - the module works on a copy until it validates. */
      moveHopper(args){
        const rearrangement = window.PolynHopperRearrangement;
        if (!rearrangement) return contract.failure("internal", { message: "Hopper rearrangement is not available." });
        const from = locate(args.recipe, args.layer, args.index);
        if (from.failure) return from.failure;
        const toLayer = from.layers.find(L=>L.name === args.toLayer) || null;
        if (!toLayer){
          from.release();
          return contract.failure("unknown_layer", { message: `Layer ${args.toLayer} is not part of the ${args.recipe} recipe.` });
        }
        if (!toLayer.hoppers[args.toIndex]){
          from.release();
          return contract.failure("unknown_hopper", { field: "toIndex", message: `Layer ${args.toLayer} has no hopper ${args.toIndex + 1}.` });
        }
        const before = snapshotRecipeEdit(args.recipe);
        const moved = rearrangement.move(from.layers, { layer: args.layer, index: args.index }, { layer: args.toLayer, index: args.toIndex });
        if (!moved.ok){
          from.release();
          if (moved.reason === "invalid") return contract.failure("blend_total", { message: "Move rejected: percentages would be invalid." });
          if (moved.reason === "empty_source") return contract.failure("empty_hopper");
          return unchanged();
        }
        // Two positions holding the same assignment swap into the same
        // recipe: the module applied, nothing moved, and nothing is saved.
        if (JSON.stringify(snapshotRecipeEdit(args.recipe)) === JSON.stringify(before)){ from.release(); return unchanged(); }
        const persisted = commit({ sync: true, immediate: true, kind: "rearrange-hoppers" });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The Recipe grid's clock button (toggleTracking), exactly: the
       * hopper's `track` flag set, the grid rebuilt (which is where its
       * tracked-cell state and "N hoppers tracked" status come from),
       * synced at once as "tracking", saved. No history entry: the grid
       * records none, because tracking is runtime state of the running
       * job and not part of the recipe. Current only - the plan cannot
       * carry it (next-recipe.js), and the contract refuses "next" before
       * this is reached; the same rule is stated here so the adapter
       * cannot be handed a plan by any other route. A command that states
       * the flag the hopper already has is a no-op, as the grid's own
       * button cannot be pressed to no effect. */
      setHopperTracking(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Tracking belongs to the running job, not to the planned recipe." });
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        if (!!at.hopper.track === args.track) return unchanged();
        at.hopper.track = args.track;
        const persisted = commit({ sync: true, immediate: true, kind: "tracking" });
        return done(true, persisted);
      },

      /* The Timeline row's I/O toggle, exactly: the hopper's `pumpOff`
       * flag set, saved, synced at once as "pump-off" - validateAndCompute
       * redraws the Timeline rows, which are the one place the floor UI
       * shows pump state, so the grid is not rebuilt. No history entry,
       * as the toggle records none. Current only, for the same reason as
       * tracking. Untracking a hopper does not clear its pump state in
       * the floor UI (only Reset tracking does), and it does not here. */
      setPumpOff(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Pump-off belongs to the running job, not to the planned recipe." });
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        if (!!at.hopper.pumpOff === args.pumpOff) return unchanged();
        // When the pump went off is runtime state too, kept with the
        // physical hopper and synced with the job (never in a recipe or a
        // weight profile), and only while it is off: a "ran out early"
        // correction measures from it.
        if (args.pumpOff) at.hopper.pumpOffAt = Date.now(); else delete at.hopper.pumpOffAt;
        at.hopper.pumpOff = args.pumpOff;
        const persisted = commit({ sync: true, immediate: true, kind: "pump-off", grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The toolbar's Reset tracking (resetTracking above), less its
       * confirm(): the same clearAllTracking - every hopper of the running
       * job untracked and its pump marked running - then the tracking
       * toggle's own tail (the grid rebuilt, since it shows tracked cells;
       * validateAndCompute redrawing the Timeline rows; saved), synced at
       * once under the toolbar's own "reset-tracking" kind. Station asks
       * for its confirmation on its own surface, so none is asked here. No
       * history entry: tracking is runtime state, not recipe state. With
       * nothing tracked and no pump off the command is a no-op, as the
       * toolbar's button returns before asking. Current only, as every
       * runtime command is. */
      resetTracking(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Tracking belongs to the running job, not to the planned recipe." });
        if (!hasTrackedHoppers()) return unchanged();
        clearAllTracking();
        const persisted = commit({ sync: true, immediate: true, kind: "reset-tracking" });
        return done(true, persisted);
      },

      /* The Output field, exactly (the gauge tile's #lineRate and the status
       * bar's #workspaceOutputInput share this path): state.lineRate set,
       * validateAndCompute({ sync:true }) - which re-derives every run-down
       * and notifies RT Sync as an ordinary debounced edit - and saveSession.
       * The two hidden inputs and the phone readout are mirrored as the
       * status-bar handler mirrors them, so the floor UI shows the value the
       * console set. No history entry: the field records none - line output
       * is job state, not recipe state. Zero is "not set", as the fields
       * read it. */
      setLineRate(args){
        if (clampNum(state.lineRate) === args.lineRate) return unchanged();
        state.lineRate = args.lineRate;
        const lineRateEl = $("lineRate");
        if (lineRateEl) lineRateEl.value = String(state.lineRate);
        const workspaceEl = $("workspaceOutputInput");
        if (workspaceEl) workspaceEl.value = state.lineRate > 0 ? String(state.lineRate) : "";
        syncMobileLineRateReadout();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The Changeover field, exactly: state.changeoverTime is the clock
       * time "HH:MM" the job stores and synchronizes, changeoverSetAt the
       * moment it was set, then the same tail as the field's input event.
       * The command states an absolute instant; the clock time is derived
       * from it here, in this device's local time, which is the same
       * reading parseChangeoverDate makes of it (today, or tomorrow when
       * the time has already passed today, with the field's one-minute
       * grace). What the job cannot store is refused rather than stored
       * wrongly: an instant already past, or more than a day away. Setting
       * the same time again is a change only when the stored one has gone
       * stale - that is the field's "confirm or update it" - and a no-op
       * otherwise. */
      setChangeover(args){
        const now = Date.now();
        let value = "";
        if (args.at !== null){
          if (args.at < now - 60 * 1000){
            return contract.failure("out_of_range", { field: "at", message: "That changeover time has already passed." });
          }
          if (args.at > now + 24 * 60 * 60 * 1000){
            return contract.failure("out_of_range", { field: "at", message: "The changeover must be within the next 24 hours: the job stores it as a clock time." });
          }
          const date = new Date(args.at);
          value = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
        }
        const same = (state.changeoverTime || "") === value;
        if (same && !(value && isChangeoverStale(state.changeoverSetAt, new Date(now)))) return unchanged();
        state.changeoverTime = value;
        state.changeoverSetAt = value ? now : null;
        const changeoverEl = $("changeoverTime");
        if (changeoverEl) changeoverEl.value = state.changeoverTime;
        const workspaceEl = $("workspaceChangeoverInput");
        if (workspaceEl) workspaceEl.value = state.changeoverTime;
        syncChangeoverTimeDisplay();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* Resin Totals' two fields (#prodResinLb / #scrapResinLb): the value
       * set on state, then the same tail as the Output command - commit()
       * runs validateAndCompute({ sync:true }), which redraws Resin Totals
       * (renderResinCalculator, mirroring the value into the field itself
       * unless the operator is typing in it) and notifies RT Sync as an
       * ordinary debounced edit, then saveSession. The fields' own
       * handlers skip the run-down recompute; here it is a harmless
       * re-derivation, and the executor stays on the one tail every job
       * value takes rather than reaching into the sync layer itself. No
       * history entry: job state, not recipe state. Zero is "not
       * entered", as the fields read an emptied value. */
      setProductionPounds(args){
        if (clampNum(state.prodResinLb) === args.pounds) return unchanged();
        state.prodResinLb = args.pounds;
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },
      setScrapPounds(args){
        if (clampNum(state.scrapResinLb) === args.pounds) return unchanged();
        state.scrapResinLb = args.pounds;
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The Weights page's field, exactly: the hopper's receiver weight
       * set, then the field's own tail - validateAndCompute({ sync: true })
       * and the session saved (buildWeightsCell), so the change is an
       * ordinary "edit" to RT Sync, not immediate. The hidden weights grid
       * is rebuilt so the floor UI's fields read the value, as loading a
       * profile does. No history entry: the field records none, and a
       * receiver weight is the hopper's, not the recipe's. Current only -
       * the contract refuses "next" already; said again here so the
       * executor never trusts a bridge. */
      setHopperWeight(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Receiver weights belong to the physical hoppers, not to the planned recipe." });
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        if (clampNum(at.hopper.weight) === args.weight) return unchanged();
        at.hopper.weight = args.weight;
        renderWeightsArea();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The page's bulk apply: several hoppers' weights written, then ONE
       * tail - one save, one sync notification - as the floor UI's Apply
       * button does for its selection. Every position is resolved before
       * any is written, so an unknown hopper refuses the whole request
       * and leaves the line exactly as it was. */
      setHopperWeights(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Receiver weights belong to the physical hoppers, not to the planned recipe." });
        const writes = [];
        for (const entry of args.weights) {
          const at = locate(args.recipe, entry.layer, entry.index);
          if (at.failure) return at.failure;
          if (clampNum(at.hopper.weight) !== entry.weight) writes.push({ hopper: at.hopper, weight: entry.weight });
        }
        if (!writes.length) return unchanged();
        for (const write of writes) write.hopper.weight = write.weight;
        renderWeightsArea();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* Smart Hoppers' geometry: the wrench popover's field. The measure
       * is stated in the line's own terms, and the line decides which
       * terms those are (currentSmartHopperGeometryMode, the one resolver
       * every surface uses) - a height for a volume line is refused rather
       * than stored where nothing would read it. Same tail as the weight:
       * validated, saved, synced; the hidden weights grid rebuilt so its
       * fields agree; no history. Current only, said again here. */
      setHopperGeometry(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Hopper geometry belongs to the physical hoppers, not to the planned recipe." });
        const wrong = geometryRefusal(args.dimension);
        if (wrong) return wrong;
        const at = locate(args.recipe, args.layer, args.index);
        if (at.failure) return at.failure;
        const field = args.dimension === "volume" ? "usableGallons" : "usableHeight";
        if (clampNum(at.hopper[field]) === args.value) return unchanged();
        at.hopper[field] = args.value;
        renderWeightsArea();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The bulk apply's geometry: every position and every dimension
       * checked before anything is written, then ONE tail. */
      setHopperGeometries(args){
        if (args.recipe !== "current") return contract.failure("bad_argument", { field: "recipe", message: "Hopper geometry belongs to the physical hoppers, not to the planned recipe." });
        const writes = [];
        for (const entry of args.geometries) {
          const wrong = geometryRefusal(entry.dimension);
          if (wrong) return wrong;
          const at = locate(args.recipe, entry.layer, entry.index);
          if (at.failure) return at.failure;
          const field = entry.dimension === "volume" ? "usableGallons" : "usableHeight";
          if (clampNum(at.hopper[field]) !== entry.value) writes.push({ hopper: at.hopper, field, value: entry.value });
        }
        if (!writes.length) return unchanged();
        for (const write of writes) write.hopper[write.field] = write.value;
        renderWeightsArea();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The shared circumference field: one value for the line's hoppers,
       * written through setWorkspaceHopperCircumference so the legacy
       * per-hopper mirror stays aligned, as the field itself does. Only a
       * cylindrical line has one to set. */
      setHopperCircumference(args){
        const mode = currentSmartHopperGeometryMode();
        if (mode !== "cylindrical") {
          return contract.failure("bad_argument", { field: "circumference", message: mode === "volume"
            ? "This line measures its hoppers by volume; it has no shared circumference."
            : "Connect this desktop to an identified line to set a hopper circumference." });
        }
        if (clampNum(state.hopperCircumference) === args.circumference) return unchanged();
        setWorkspaceHopperCircumference(args.circumference);
        renderWeightsArea();
        const persisted = commit({ sync: true, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The Smart Hoppers switch: this device's preference, as the floor
       * UI's toggle flips it - saved, and validateAndCompute({ sync:false })
       * so every run-down and every SMART badge re-reads the effective
       * weights (refreshSmartHopperState runs in that tail); nothing is
       * synced, because nothing shared changed. The weights grid is
       * rebuilt as the toggle's own setter rebuilds it, which also re-syncs
       * the toggle's face. Unavailable off an identified line, as the
       * floor UI offers no switch there. */
      setSmartHoppers(args){
        if (currentSmartHopperGeometryMode() === null) {
          return contract.failure("unavailable", { message: "Connect this desktop to an identified line to use Smart Hoppers." });
        }
        if (!!state.smartHoppersEnabled === args.enabled) return unchanged();
        state.smartHoppersEnabled = args.enabled;
        renderWeightsArea();
        const persisted = commit({ sync: false, grid: false, hookups: false });
        return done(true, persisted);
      },

      /* The pump-off alarm: this device's preference, as the floor UI's
       * "Alarm when pump-off is due" toggle flips it - applied, the alerts
       * rescheduled by the compute's tail, saved, never synced. Turning it
       * on asks the browser what the toggle asks (primeTimelineAlarm), and
       * then the Android app's alarm permissions, after the change is
       * made: the command's own answer never waits on a permission. */
      setTimelineAlarm(args){
        if (!!state.mobileTimelineAlarm === args.enabled) return unchanged();
        applyMobileTimelineAlarm(args.enabled);
        const persisted = commit({ sync: false, grid: false, hookups: false });
        if (args.enabled) primeTimelineAlarm().then(() => requestNativeTimelineAlarmPermission()).catch(() => {});
        return done(true, persisted);
      },

      /* The two moves between the recipes, each the floor UI's own function
       * with its own tail (Load Next Recipe, Load Current Recipe): the plan
       * promoted over the running recipe - weights, tracking, pump-off and
       * geometry carried forward by the hopper in each position, the plan
       * kept - or the running recipe copied over the plan. A plan that is
       * not promotable (nothing planned, or shares/blends off 100) is
       * refused as no_plan; one that would change nothing is a no-op. */
      promoteNextRecipe(){
        const N = window.PolynNextRecipe;
        if (!N?.isPromotable(state.nextRecipe)) return contract.failure("no_plan", {
          message: N?.isMeaningful(state.nextRecipe) ? "The planned recipe cannot be loaded yet: its layer shares or a layer's hopper percentages do not total 100." : undefined
        });
        if (N.summarizeChange(N.fromCurrent(state), state.nextRecipe)?.unchanged) return unchanged();
        const result = loadNextRecipeIntoCurrent();
        if (!result?.ok) return contract.failure("internal", { message: result?.message });
        return done(true, true);
      },
      copyCurrentToNext(){
        const N = window.PolynNextRecipe;
        const current = N?.fromCurrent(state);
        if (!N?.isMeaningful(current)) return contract.failure("no_plan", { message: "The running recipe has nothing to copy into the plan." });
        if (N.summarizeChange(state.nextRecipe, current)?.unchanged) return unchanged();
        const result = loadCurrentRecipeIntoNext();
        if (!result?.ok) return contract.failure("internal");
        return done(true, true);
      },

      /* The grid's per-layer Paste (copyLayer / copyLayerResinOnly in the
       * recipe editor), addressed explicitly: every hopper's resin and
       * blend on the source written onto the destination - resin only
       * when the destination is a 3-layer line's core (isResinOnlyCopyTarget,
       * the grid's one exception) - then H1 re-derived, which for a source
       * whose blend totals is the value the grid copied verbatim. Both
       * layers are resolved before anything is written; the same layer
       * twice, or a destination already holding the source's assignment,
       * changes nothing and is a no-op. One history entry, as the grid's
       * paste records one. */
      copyLayer(args){
        const from = locate(args.recipe, args.layer);
        if (from.failure) return from.failure;
        const to = from.layers.find(L=>L.name === args.toLayer) || null;
        if (!to){
          from.release();
          return contract.failure("unknown_layer", { message: `Layer ${args.toLayer} is not part of the ${args.recipe} recipe.` });
        }
        if (to === from.layer){ from.release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        const resinOnly = isResinOnlyCopyTarget(state.lineType, to.name);
        for (let i = 0; i < HOPPERS_PER_LAYER; i++){
          to.hoppers[i].resinName = normName(from.layer.hoppers[i].resinName);
          if (!resinOnly) to.hoppers[i].pct = clampNum(from.layer.hoppers[i].pct);
        }
        if (!resinOnly) recomputeAutoH1(to);
        if (JSON.stringify(snapshotRecipeEdit(args.recipe)) === JSON.stringify(before)){ from.release(); return unchanged(); }
        const persisted = commit({ sync: true });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The grid's Reset all, scoped to one layer: every hopper's resin
       * cleared and its percentage zeroed - H1 included, and not re-derived,
       * exactly as Reset all leaves it, so an emptied layer reads as empty
       * rather than as H1 at 100 - and its tracking and pump state cleared
       * (the running job's; the plan has neither). Scanned lots are left
       * alone: they are kept per resin, and a resin cleared here may still
       * run on another layer. Synced at once as "recipe-clear", as the
       * cell's × is; one history entry. A layer already empty is a no-op -
       * judged without H1's percentage, which ensureLayers and the plan's
       * working copy re-derive to the remainder (100, on an empty layer)
       * whenever the recipe is rebuilt. */
      clearLayer(args){
        const at = locate(args.recipe, args.layer);
        if (at.failure) return at.failure;
        const clear = at.layer.hoppers.every((hopper, index)=>!normName(hopper.resinName) && (index === 0 || clampNum(hopper.pct) === 0) && !hopper.track && !hopper.pumpOff);
        if (clear){ at.release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        at.layer.hoppers.forEach(hopper=>{
          hopper.resinName = "";
          hopper.pct = 0;
          hopper.track = false;
          hopper.pumpOff = false;
          delete hopper.pumpOffAt;
        });
        const persisted = commit({ sync: true, immediate: true, kind: "recipe-clear" });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The grid's Bulk edit apply, for the resin: several hoppers' resins
       * written, then ONE tail - one save, one sync notification, one
       * history entry - as the Apply button does for its selection. Every
       * position is resolved before any is written, so an unknown hopper
       * refuses the whole request and leaves the recipe exactly as it was;
       * a list that changes nothing is a no-op. */
      setHopperResins(args){
        const writes = [];
        let release = null;
        for (const entry of args.resins){
          const at = locate(args.recipe, entry.layer, entry.index);
          if (at.failure){ if (release) release(); return at.failure; }
          release = release || at.release;
          const resin = normName(entry.resin);
          if (normName(at.hopper.resinName) !== resin) writes.push({ hopper: at.hopper, resin });
        }
        if (!writes.length){ if (release) release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        for (const write of writes) write.hopper.resinName = write.resin;
        const persisted = commit({ sync: true });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* Station's hopper edit over a selection: each listed hopper's resin
       * and/or blend, then ONE tail - one save, one sync notification, one
       * history entry - as setHopperResins is for the resin alone. Every
       * position is resolved and every blend checked before anything is
       * written, so a refusal leaves the recipe exactly as it was. Every
       * listed blend stands; what they leave over or take goes to the
       * unlisted hopper holding the most (validation.balanceHopperBlends),
       * and a layer that would not total 100 is refused. A list that
       * changes nothing is a no-op. */
      setHopperAssignments(args){
        const writes = [];
        const edits = new Map();   // layer object -> { index: pct }, the listed blends
        let release = null;
        for (const entry of args.hoppers){
          const hasPct = Object.prototype.hasOwnProperty.call(entry, "pct");
          const at = locate(args.recipe, entry.layer, entry.index);
          if (at.failure){ if (release) release(); return at.failure; }
          release = release || at.release;
          const write = { hopper: at.hopper, layer: at.layer };
          if (Object.prototype.hasOwnProperty.call(entry, "resin")){
            const resin = normName(entry.resin);
            if (normName(at.hopper.resinName) !== resin) write.resin = resin;
          }
          if (hasPct){
            if (!edits.has(at.layer)) edits.set(at.layer, {});
            edits.get(at.layer)[entry.index] = entry.pct;
            if (clampNum(at.hopper.pct) !== entry.pct) write.pct = entry.pct;
          }
          if (write.resin !== undefined || write.pct !== undefined) writes.push(write);
        }
        const balances = new Map();   // layer object -> the blends it ends up with
        for (const [layer, listed] of edits){
          if (!writes.some(write=>write.layer === layer && write.pct !== undefined)) continue;
          // Balanced over the resins as the list leaves them.
          const after = layer.hoppers.map(hopper=>{
            const write = writes.find(item=>item.hopper === hopper);
            return { pct: hopper.pct, resinName: write?.resin ?? hopper.resinName };
          });
          const balance = validation.balanceHopperBlends(after, listed);
          if (!balance.valid){
            if (release) release();
            return contract.failure("blend_total", { total: balance.total, message: balance.message });
          }
          balances.set(layer, balance.pcts);
        }
        if (!writes.length){ if (release) release(); return unchanged(); }
        const before = snapshotRecipeEdit(args.recipe);
        for (const write of writes) if (write.resin !== undefined) write.hopper.resinName = write.resin;
        for (const [layer, pcts] of balances){
          pcts.forEach((pct, i)=>{ layer.hoppers[i].pct = pct; });
          recomputeAutoH1(layer);
        }
        const persisted = commit({ sync: true });
        recordRecipeEdit(before, args.recipe);
        return done(true, persisted);
      },

      /* The toolbar's Undo/Redo, addressed explicitly. Checked before the
       * helper runs so an empty stack never touches Next's working copy. */
      undo(args){
        if (!recipeEditHistory[args.recipe].undo.length) return contract.failure("nothing_to_undo");
        return done(true, undoRecipeEdit(args.recipe));
      },
      redo(args){
        if (!recipeEditHistory[args.recipe].redo.length){
          return contract.failure("nothing_to_undo", { message: "There is nothing to redo." });
        }
        return done(true, redoRecipeEdit(args.recipe));
      }
    };

    function execute(command, args){
      try{
        const handler = Object.prototype.hasOwnProperty.call(commands, command) ? commands[command] : null;
        if (!handler) return contract.failure("unknown_command");
        return refusal() || handler(args);
      }catch(error){
        return contract.failure("internal");
      }
    }

    return { execute, capabilities: Object.keys(commands) };
  }

  /* Install the executor: the one producer the command bridge accepts.
   * Optional and failure-tolerant like connectStationBridge below: a floor
   * UI whose console cannot write is still a floor UI. */
  function connectStationCommands(){
    if (!stationCommands || !stationCommandContract || stationCommandHandle) return;
    try{
      const executor = createStationCommandExecutor();
      stationCommandHandle = stationCommands.connect({ execute: executor.execute, capabilities: executor.capabilities });
    }catch(error){ stationCommandHandle = null; }
  }

  /* Register this application as the Station console's read-only source.
   *
   * `read` is a lazy projection: the bridge calls it only when a consumer
   * actually asks for a snapshot, and deep-clones and freezes whatever comes
   * back before handing it out. `state` itself is never passed anywhere - the
   * projection builds a new plain object every call - so nothing here widens
   * what the rest of the app can reach.
   *
   * Failure is swallowed on purpose. A console that cannot be fed is a console
   * that shows its own empty state; it is not a reason for the floor UI to
   * fail to start. */
  function connectStationBridge(){
    if (!stationBridge || stationBridgeHandle) return;
    try{
      stationBridgeHandle = stationBridge.connect({
        read: ()=>stationBridge.project(state, {
          lineConfiguration: derivedLineConfiguration(),
          // The run-down formula's own weight, Smart Hoppers included, so the
          // console never has to re-derive a number this app already resolves.
          resolveHopperWeight: effectiveHopperWeight,
          // And why: the Smart Hoppers computation itself, per hopper, and
          // the line's geometry mode from the one resolver - so Station can
          // show a computed weight as computed without a second reading
          // of the line number or the catalog.
          resolveSmartHopper: smartHopperComputation,
          smartHopperGeometryMode: currentSmartHopperGeometryMode(),
          // The plan as this app reads it when it needs the effective one:
          // the working copy while the operator has one open, the durable
          // payload otherwise. Reading state.nextRecipe directly would show
          // the console a plan one save behind the operator.
          plannedRecipe: plannedRecipePayload(),
          history: recipeHistoryAvailability()
        })
      });
    }catch(error){ stationBridgeHandle = null; }
  }

  /* Register this application as the source of Station's line connection
   * console, and hand it the RT Sync actions it may ask for.
   *
   * The actions are the floor UI's own closures, passed in by setupLineSync
   * once they exist: Station's Refresh IS the status bar's refresh, Station's
   * Add Device IS the panel's Generate Link Code. Nothing here reaches RT
   * Sync by a second path, and nothing Station can ask for skips
   * runLineSyncAction's in-flight guard or its error reporting.
   *
   * The descriptor is projected by the bridge's own allow-list (project()),
   * from cloud-sync's public state plus the line number PolynLineIdentity
   * resolves for the selected workspace - the same resolver the state bridge
   * and the recipe scanners use, so there is one answer to "which line".
   *
   * Optional and failure-tolerant like the other two bridges. */
  function connectStationConnection(actions){
    if (!stationConnection || stationConnectionHandle) return;
    try{
      stationConnectionHandle = stationConnection.connect({
        read: ()=>{
          const syncState = lineSync?.getState?.() || null;
          const workspace = syncState?.selectedWorkspaceId && syncState.selectedWorkspace?.id === syncState.selectedWorkspaceId
            ? syncState.selectedWorkspace
            : null;
          const lineNumber = window.PolynLineIdentity?.workspaceLineNumber?.(workspace) ?? null;
          const configuration = lineNumber !== null ? window.PolynLineIdentity?.getLineConfiguration?.(lineNumber) : null;
          return stationConnection.project(syncState, {
            lineNumber,
            displayName: configuration?.displayName || "",
            busy: lineSyncActionInFlight,
            busyAction: lineSyncBusyAction,
            joinUrl: syncState?.generatedCode ? rtSyncLinkUrl(syncState.generatedCode) : "",
            // The remembered lines' numbers and display names, resolved the
            // same way as the selected line's, so the console names them alike.
            workspaces: (syncState?.workspaces || []).map(item=>{
              const number = window.PolynLineIdentity?.workspaceLineNumber?.(item) ?? null;
              const lineConfiguration = number !== null ? window.PolynLineIdentity?.getLineConfiguration?.(number) : null;
              return { id: item?.id, lineNumber: number, displayName: lineConfiguration?.displayName || "" };
            })
          });
        },
        actions
      });
    }catch(error){ stationConnectionHandle = null; }
  }

  /* Register this application as the source of Station's Recipe Book, and
   * hand it the three saved-recipe actions it may ask for.
   *
   * The book is projected by the bridge's own allow-list (project()) from
   * the workspace-configurations service's cached envelope for the selected
   * workspace - the same cache the floor UI's Recipe Book lists - and the
   * line's name from the same resolver the state bridge uses. The actions
   * are this file's own tails: a save is the service's create with the
   * recipe payload createRecipePayload builds from live state (exactly what
   * the Save Current Recipe dialog submits), a replace is the service's
   * update with that payload (the Update action), a refresh is
   * refreshWorkspaceConfigurations. Each finishes through
   * finishWorkspaceConfigurationMutation, so the floor UI's own lists and
   * status follow a save made from Station as they follow one made here.
   *
   * Optional and failure-tolerant like the other three bridges. */
  function stationWeightProfilePayload(){ return window.PolynWorkspaceConfigurationPayloads?.createReceiverWeightProfile(state) || null; }
  function connectStationWeightProfiles(){
    if (!stationWeightProfiles || stationWeightProfilesHandle) return;
    const NO_WORKSPACE = { ok:false, code:"unavailable", message:"Connect to an RT Sync workspace to use shared weight profiles." };
    const GONE = { ok:false, code:"not_found", message:"That weight profile is no longer in this workspace." };
    // A saved profile by id, from the service's own list for the selected
    // workspace - never another workspace's, never a recipe.
    function findWeightProfile(id){
      const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
      if (!workspaceId || !workspaceConfigurations) return { workspaceId:"", existing:null };
      const existing = workspaceConfigurations.listReceiverWeightProfiles(workspaceId).items.find(item=>item.id === id && item.type === "receiver_weight_profile") || null;
      return { workspaceId, existing };
    }
    try{
      stationWeightProfilesHandle = stationWeightProfiles.connect({
        read: ()=>{
          const syncState = lineSync?.getState?.() || null;
          const workspaceId = syncState?.selectedWorkspaceId || "";
          const configuration = derivedLineConfiguration(syncState);
          return stationWeightProfiles.project(workspaceId && workspaceConfigurations ? workspaceConfigurations.getCached(workspaceId) : null, {
            workspaceId,
            displayName: configuration?.displayName || syncState?.selectedWorkspace?.name || "",
            refreshing: workspaceConfigurationRefreshInFlight
          });
        },
        actions: {
          saveCurrentWeights: async ({ name })=>{
            const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
            if (!workspaceId || !workspaceConfigurations) return NO_WORKSPACE;
            const payload = stationWeightProfilePayload();
            if (!payload) return { ok:false, code:"failed", message:"The line's receiver weights could not be read." };
            const result = await workspaceConfigurations.create(workspaceId, "receiver_weight_profile", name, payload);
            if (result?.code !== "duplicate_name") finishWorkspaceConfigurationMutation(result, "Configuration saved successfully.");
            return result;
          },
          // Update, rename, duplicate and delete ARE the floor UI's own
          // closures: mutateWorkspaceConfiguration, with its messages.
          replaceWeightProfile: async ({ id })=>{
            const { workspaceId, existing } = findWeightProfile(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("update", existing);
          },
          renameWeightProfile: async ({ id, name })=>{
            const { workspaceId, existing } = findWeightProfile(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("rename", existing, name);
          },
          duplicateWeightProfile: async ({ id, name })=>{
            const { workspaceId, existing } = findWeightProfile(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("duplicate", existing, name);
          },
          deleteWeightProfile: async ({ id })=>{
            const { workspaceId, existing } = findWeightProfile(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("delete", existing);
          },
          // The load is the floor UI's own apply, with its own tail: the
          // payload helper's validated, atomic write, the weights grid
          // rebuilt, the session saved, RT Sync told at once. Station is
          // told only whether it took, and why not.
          loadWeightProfile: async ({ id })=>{
            const { workspaceId, existing } = findWeightProfile(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            const result = applyWorkspaceConfiguration(existing);
            return result?.ok ? { ok:true } : { ok:false, code:"incompatible", message: result?.message || "This shared configuration could not be loaded." };
          },
          refresh: async ()=>{
            const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
            if (!workspaceId || !workspaceConfigurations) return NO_WORKSPACE;
            await refreshWorkspaceConfigurations();
            return { ok:true };
          }
        }
      });
    }catch(error){ stationWeightProfilesHandle = null; }
  }

  function stationRecipePayload(){ return window.PolynWorkspaceConfigurationPayloads?.createRecipePayload(state) || null; }
  function connectStationRecipes(){
    if (!stationRecipes || stationRecipesHandle) return;
    const NO_WORKSPACE = { ok:false, code:"unavailable", message:"Connect to an RT Sync workspace to use shared recipes." };
    const GONE = { ok:false, code:"not_found", message:"That saved recipe is no longer in this workspace." };
    // A saved recipe by id, from the service's own list for the selected
    // workspace - never another workspace's, never a weight profile.
    function findRecipe(id){
      const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
      if (!workspaceId || !workspaceConfigurations) return { workspaceId:"", existing:null };
      const existing = workspaceConfigurations.listRecipes(workspaceId).items.find(item=>item.id === id && item.type === "recipe") || null;
      return { workspaceId, existing };
    }
    try{
      stationRecipesHandle = stationRecipes.connect({
        read: ()=>{
          const syncState = lineSync?.getState?.() || null;
          const workspaceId = syncState?.selectedWorkspaceId || "";
          const configuration = derivedLineConfiguration(syncState);
          return stationRecipes.project(workspaceId && workspaceConfigurations ? workspaceConfigurations.getCached(workspaceId) : null, {
            workspaceId,
            displayName: configuration?.displayName || syncState?.selectedWorkspace?.name || "",
            refreshing: workspaceConfigurationRefreshInFlight
          });
        },
        actions: {
          saveCurrentRecipe: async ({ name })=>{
            const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
            if (!workspaceId || !workspaceConfigurations) return { ok:false, code:"unavailable", message:"Connect to an RT Sync workspace to save shared recipes." };
            const payload = stationRecipePayload();
            if (!payload) return { ok:false, code:"failed", message:"The running recipe could not be read." };
            const result = await workspaceConfigurations.create(workspaceId, "recipe", name, payload);
            if (result?.code !== "duplicate_name") finishWorkspaceConfigurationMutation(result, "Configuration saved successfully.");
            return result;
          },
          // The planned recipe, as the floor UI's Save Next Recipe saves it:
          // the same payload the state bridge projects (the working copy
          // when the Next tab holds one), refused while nothing is planned
          // - the floor UI holds its button on the same test.
          saveNextRecipe: async ({ name })=>{
            const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
            if (!workspaceId || !workspaceConfigurations) return { ok:false, code:"unavailable", message:"Connect to an RT Sync workspace to save shared recipes." };
            const payload = plannedRecipePayload();
            if (!payload || !window.PolynNextRecipe?.isMeaningful(payload)) return { ok:false, code:"unavailable", message:"Plan a Next Recipe before saving it." };
            const result = await workspaceConfigurations.create(workspaceId, "recipe", name, payload);
            if (result?.code !== "duplicate_name") finishWorkspaceConfigurationMutation(result, "Configuration saved successfully.");
            return result;
          },
          // Update, rename, duplicate and delete ARE the floor UI's own
          // closures: mutateWorkspaceConfiguration, with its messages.
          replaceRecipe: async ({ id })=>{
            const { workspaceId, existing } = findRecipe(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("update", existing);
          },
          renameRecipe: async ({ id, name })=>{
            const { workspaceId, existing } = findRecipe(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("rename", existing, name);
          },
          duplicateRecipe: async ({ id, name })=>{
            const { workspaceId, existing } = findRecipe(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("duplicate", existing, name);
          },
          deleteRecipe: async ({ id })=>{
            const { workspaceId, existing } = findRecipe(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            return mutateWorkspaceConfiguration("delete", existing);
          },
          // The load is the floor UI's own apply, with its own two
          // destinations and tails: into Current, the layer-count guard,
          // the payload helper's validated atomic write, render / validate
          // / save and RT Sync told at once; into Next, the plan replaced
          // and the session saved. Station is told only whether it took.
          loadRecipe: async ({ id, destination })=>{
            const { workspaceId, existing } = findRecipe(id);
            if (!workspaceId) return NO_WORKSPACE;
            if (!existing) return GONE;
            const result = applyWorkspaceConfiguration(existing, destination);
            return result?.ok ? { ok:true } : { ok:false, code:"incompatible", message: result?.message || "This shared recipe could not be loaded." };
          },
          refresh: async ()=>{
            const workspaceId = lineSync?.getState?.().selectedWorkspaceId || "";
            if (!workspaceId || !workspaceConfigurations) return { ok:false, code:"unavailable", message:"Connect to an RT Sync workspace to view shared recipes." };
            await refreshWorkspaceConfigurations();
            return { ok:true };
          }
        }
      });
    }catch(error){ stationRecipesHandle = null; }
  }

  function setupLineSync(){
    if (!window.PolynCloudSync || !window.PolynSyncStorage) return;
    lineSync = window.PolynCloudSync.create({
      config: window.POLYN_SUPABASE_CONFIG || {},
      syncStorage: window.PolynSyncStorage,
      storage: localStorage,
      supabaseLibrary: window.supabase,
      adapter: {
        getActiveJob: snapshotSharedActiveJob,
        validateActiveJob: validation.validateActiveJobPayload,
        applyRemoteActiveJob: applySharedActiveJob,
        applyLocalReplacement: applySharedActiveJob,
        getSavedConfigs: readConfigs,
        replaceSavedConfigs: replaceSavedConfigsFromSync,
        resolveActiveConflict: resolveLineSyncConflict,
        onStateChange: renderLineSync,
        onStorageError: showStorageWarning
      }
    });
    window.addEventListener("polyn:line-configurations", ()=>{
      const syncState = lineSync?.getState?.();
      if (!syncState) return;
      renderLineSync(syncState);
      // Station draws the line's structure from the state bridge's
      // snapshot, which reads derivedLineConfiguration() when it is taken;
      // the definitions just moved, so say the snapshot has. The layer
      // count, if it changed, is enforced by the render above and publishes
      // again on its own; orientation and naming reach the stage here.
      stationBridgeHandle?.publish();
    });
    if (window.PolynWorkspaceConfigurations){
      workspaceConfigurations = window.PolynWorkspaceConfigurations.create({
        storage: localStorage,
        getTransport: ()=>lineSync?.getWorkspaceConfigurationTransport?.()
      });
      workspaceConfigurations.subscribe(snapshot=>{
        if (snapshot.workspaceId === lineSync?.getState?.().selectedWorkspaceId) renderWorkspaceConfigurations(lineSync.getState());
        // Station's Recipe Book reads the same cache; every change to it
        // arrives here, so this is where the book is announced.
        stationRecipesHandle?.publish();
        stationWeightProfilesHandle?.publish();
      });
      $("workspaceConfigurationsRefresh")?.addEventListener("click",()=>void refreshWorkspaceConfigurations());
      $("workspaceSaveProfile")?.addEventListener("click",()=>openWorkspaceConfigurationDialog("save-profile"));
      $("workspaceSaveRecipe")?.addEventListener("click",()=>openWorkspaceConfigurationDialog("save-recipe"));
      $("setupSaveWeightProfile")?.addEventListener("click",()=>openWorkspaceConfigurationDialog("save-profile"));
    }

    $("lineSyncWorkspaceSelect")?.addEventListener("change",event=>{
      if (event.target.value) runLineSyncAction(()=>lineSync.selectWorkspace(event.target.value));
    });
    $("desktopLineSyncSetupBtn")?.addEventListener("click",()=>{
      const syncState = lineSync.getState();
      const selection = $("desktopLineSyncSetupSelection");
      const selectedId = syncState.selectedWorkspaceId || $("desktopLineSyncWorkspaceSelect")?.value;
      if (syncState.selectedWorkspaceId){
        void runLineSyncAction(()=>lineSync.refreshSelected(), "refresh");
      } else if (selection?.hidden){
        selection.hidden = false;
        renderDesktopLineSyncSetup(lineSync.getState(), lineSync.getState().status || "Local only");
      } else if (selectedId){
        void runLineSyncAction(()=>lineSync.selectWorkspace(selectedId), "connect");
      }
    });
    $("lineSyncDeviceLabel")?.addEventListener("change",event=>runLineSyncAction(()=>lineSync.updateDeviceLabel(event.target.value)));
    $("lineSyncJoinBtn")?.addEventListener("click",()=>runLineSyncAction(()=>lineSync.joinWorkspace(
      $("lineSyncJoinCode")?.value, $("lineSyncDeviceLabel")?.value
    ), "join"));
    // Link codes are case-insensitive (joinWorkspace uppercases before the
    // RPC call), but mobile keyboards default to lowercase entry despite
    // autocapitalize="characters" - some keyboards ignore it or the operator
    // switches off autocorrect. Force the displayed value to uppercase as
    // they type so what's on screen always matches the printed/shared code.
    $("lineSyncJoinCode")?.addEventListener("input",event=>{
      const upper = event.target.value.toUpperCase();
      if (event.target.value !== upper) event.target.value = upper;
      updateLineSyncJoinAvailability();
    });
    const generateLinkCodeAction = ()=>lineSync.generateLinkCode();
    const generateLinkCode = ()=>runLineSyncAction(generateLinkCodeAction, "generate-code");
    $("lineSyncGenerateCodeBtn")?.addEventListener("click",generateLinkCode);
    $("lineSyncCopyCodeBtn")?.addEventListener("click",async()=>{
      const code = lineSync.getState().generatedCode || "";
      if (!code) return;
      const button = $("lineSyncCopyCodeBtn");
      if (await copyTextToClipboard(code) && button){
        button.textContent = "Copied";
        window.setTimeout(()=>{ if (button) button.textContent = "Copy Code"; }, 1600);
      }
    });
    // refreshSelected() clears the locally-disconnected flag before
    // reconciling, which retry() deliberately doesn't (retry() also runs
    // automatically on tab visibility change, where silently reconnecting
    // a line the operator explicitly disconnected would be wrong). The
    // buttons below are an explicit "reconnect" action on both desktop and
    // mobile, so they must always use refreshSelected() when a line is
    // selected - previously only mobile did, leaving desktop with no
    // working way back into a disconnected line.
    const refreshRtSyncAction = ()=>lineSync.getState().selectedWorkspaceId
      ? lineSync.refreshSelected()
      : lineSync.retry();
    const reconnectRtSync = ()=>runLineSyncAction(refreshRtSyncAction, "refresh");
    $("lineSyncRetryBtn")?.addEventListener("click",reconnectRtSync);
    $("lineSyncRetryMobileBtn")?.addEventListener("click",reconnectRtSync);
    // Status-bar refresh: the desktop's only way to force a sync while the
    // connection looks healthy. Deliberately the same action as the other two
    // rather than a new code path into RT Sync.
    $("lineSyncRefreshStatusBtn")?.addEventListener("click",reconnectRtSync);
    // Station's line console asks for these same two closures, wrapped so
    // the answer carries the floor UI's own failure text. A refresh and a
    // reconnect are one application action (refreshSelected clears the
    // local-disconnect flag before reconciling); Station offers whichever
    // name fits the state it reads, and both arrive here.
    const stationSyncAction = async (run, name)=>{
      if (lineSyncActionInFlight) return { ok:false, code:"busy", message:"Another RT Sync action is still running." };
      const ok = await runLineSyncAction(run, name);
      return ok ? { ok:true } : { ok:false, code:"failed", message: lastLineSyncErrorMessage || "RT Sync request failed." };
    };
    connectStationConnection({
      refresh: ()=>stationSyncAction(refreshRtSyncAction, "refresh"),
      reconnect: ()=>stationSyncAction(refreshRtSyncAction, "refresh"),
      generateJoinCode: ()=>stationSyncAction(generateLinkCodeAction, "generate-code"),
      renderJoinQr: async ()=>{
        const code = lineSync.getState().generatedCode || "";
        if (!code) return { ok:false, code:"failed", message:"No join code has been generated." };
        const svg = await linkCodeQrSvg(code);
        return svg ? { ok:true, code, svg } : { ok:false, code:"failed", message:"The QR code could not be drawn." };
      },
      // The phone panel's own four: join by code, choose a remembered line,
      // leave, name this device. Each is the same cloud-sync call the panel's
      // control makes, through the same runner; the bridge has already
      // checked the arguments by field.
      joinWorkspace: (args)=>stationSyncAction(()=>lineSync.joinWorkspace(args.code, args.label), "join"),
      selectWorkspace: (args)=>{
        if (!lineSync.getState().workspaces.some(item=>item.id === args.id)) return Promise.resolve({ ok:false, code:"failed", message:"That line is not remembered on this device." });
        return stationSyncAction(()=>lineSync.selectWorkspace(args.id), "connect");
      },
      leaveWorkspace: ()=>stationSyncAction(()=>lineSync.leaveWorkspace(), "leave"),
      relabelDevice: (args)=>stationSyncAction(()=>lineSync.updateDeviceLabel(args.label), "relabel")
    });
    connectStationRecipes();
    connectStationWeightProfiles();
    $("lineSyncLeaveBtn")?.addEventListener("click",()=>{
      if (confirm("Leave RT Sync on this device? Local Resin.Tools data will remain.")) {
        void runLineSyncAction(()=>lineSync.leaveWorkspace(), "leave");
      }
    });
    // Register before initialization so an App Link delivered to an already
    // running activity cannot be missed. Cold- and warm-start URLs wait for
    // RT Sync readiness, then enter the same confirmation/join function used
    // by the existing web query parameter.
    installNativeRtSyncAppLinkHandling();
    void lineSync.initialize().then(()=>{
      rtSyncLinkHandlingReady = true;
      openRtSyncJoinFromUrl();
      queuedNativeRtSyncUrls.splice(0).forEach(url=>openRtSyncJoinFromUrl(url, true));
    });

    // Narrow bridge consumed only by workspace-recovery-ui.js: a read-only
    // descriptor of this browser's current RT Sync identity, a way to be
    // told when that descriptor may have moved, and a way to reconnect
    // through established RT Sync APIs after admin-assisted recovery. No
    // tokens, sessions, or outbox internals are exposed.
    window.PolynRtSyncBridge = {
      getRecoveryDescriptor: () => lineSync?.getRecoveryDescriptor?.()
        || { ready: false, userId: "", deviceId: "", deviceLabel: "" },
      // Every RT Sync state change arrives at renderLineSync; a listener
      // registered here is told from there, with nothing: it re-reads the
      // descriptor itself. Station's Sudo page (through the admin bridge
      // workspace-recovery-ui.js produces) is what needs it - the floor
      // UI's panel reads the descriptor when it draws and needs no call.
      onRecoveryDescriptorChange: (listener) => {
        if (typeof listener !== "function") return () => {};
        recoveryDescriptorListeners.add(listener);
        return () => recoveryDescriptorListeners.delete(listener);
      },
      getInitialActiveJob: () => snapshotSharedActiveJob(),
      // Workspace Management is the administrative home for this action, but
      // the creation itself must keep using RT Sync's established idempotent
      // create path (same device identity, payload validation, and immediate
      // reconciliation as the former operator control).
      createWorkspaceFromSudo: async (name) => {
        if (!lineSync) throw new Error("RT Sync is not ready.");
        return lineSync.createWorkspace(name, lineSync.getState().deviceLabel);
      },
      reconnectAfterRecovery: async (workspaceId) => {
        if (!lineSync || !workspaceId) return;
        await lineSync.loadWorkspaces();
        await lineSync.selectWorkspace(workspaceId);
        await refreshWorkspaceConfigurations();
      }
    };

    // Narrow bridge consumed only by beta-access-ui.js, so the Help
    // banner can ask "may this browser see the Play link?" without ever
    // touching the RT Sync client directly.
    window.PolynBetaAccessBridge = {
      getTransport: () => lineSync?.getBetaAccessTransport?.() || null
    };

    // Narrow bridge consumed only by recipe-scan-ui.js: enough to call the
    // recipe-scan Edge Function (workspace id, a fresh access token) and to
    // apply a validated result through the existing guarded recipe-apply
    // pathway. Scanning requires an active RT Sync workspace connection by
    // design - there is no local-only path.
    window.PolynRecipeScanBridge = {
      getWorkspaceId: () => lineSync?.getState?.().selectedWorkspaceId || "",
      getAccessToken: () => lineSync?.getAccessToken?.() || Promise.resolve(null),
      getLineType: () => state.lineType,
      getHopperNamingMode: () => derivedHopperNamingMode(),
      // Physical facts about the connected line - currently the layer
      // orientation the Job Traveler and Heat Sheet scanners need. Same
      // resolver the Line Setup Overview renders from, so there is no second
      // copy of the layer-order rules anywhere in the scan path.
      getLineConfiguration: () => derivedLineConfiguration(),
      // Which recipe page the review screen is about to write to. The scan
      // itself stays destination-neutral; only the confirmation names a target.
      getRecipePageLabel: destination => recipePageLabel(destination==="current" || destination==="next" ? destination : null),
      hasNonEmptyRecipe,
      applyPayload: applyScannedRecipePayload
    };
  }

    // Guided changeover estimate shared by the mobile gauge and desktop
    // status-bar triggers. Answers are a local device
    // convenience, while accepting the result deliberately goes through the
    // existing #changeoverTime input event (the single update/sync path).
    const changeoverWizardDefaults = { lineSpeed:"", footagePerRoll:"", numberUp:1, bothWinders:true, hours:0, minutes:0, rollsLeft:"" };
    let changeoverWizardAnswers = {...changeoverWizardDefaults};
    let changeoverWizardStep = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(LS_CHANGEOVER_WIZARD_KEY) || "null");
      if (saved && typeof saved === "object") changeoverWizardAnswers = {...changeoverWizardDefaults, ...saved};
    } catch {}

    function saveChangeoverWizardAnswers(){
      try { localStorage.setItem(LS_CHANGEOVER_WIZARD_KEY, JSON.stringify(changeoverWizardAnswers)); } catch {}
    }

    function changeoverWizardEstimate(){
      const lineSpeed = Number(changeoverWizardAnswers.lineSpeed);
      const footagePerRoll = Number(changeoverWizardAnswers.footagePerRoll);
      const numberUp = Number(changeoverWizardAnswers.numberUp);
      const rollsLeft = Number(changeoverWizardAnswers.rollsLeft);
      const currentSetMinutesRemaining = Number(changeoverWizardAnswers.hours) * 60 + Number(changeoverWizardAnswers.minutes);
      const winderCount = changeoverWizardAnswers.bothWinders ? 2 : 1;
      if (![lineSpeed,footagePerRoll,numberUp,rollsLeft,currentSetMinutesRemaining].every(Number.isFinite) || lineSpeed <= 0 || footagePerRoll <= 0 || numberUp < 1 || rollsLeft < 0 || currentSetMinutesRemaining < 0) return null;
      const rollsPerSet = numberUp * winderCount;
      const fullSetMinutes = footagePerRoll / lineSpeed;
      const rollsAfterCurrentSet = Math.max(0, rollsLeft - rollsPerSet);
      const futureSets = Math.ceil(rollsAfterCurrentSet / rollsPerSet);
      const remainingMinutes = currentSetMinutesRemaining + futureSets * fullSetMinutes;
      const estimatedDate = new Date(Date.now() + remainingMinutes * 60000);
      if (!Number.isFinite(remainingMinutes) || Number.isNaN(estimatedDate.getTime())) return null;
      return {rollsPerSet,futureSets,remainingMinutes,estimatedDate};
    }

    function changeoverWizardTimeValue(date){
      return `${String(date.getHours()).padStart(2,"0")}:${String(date.getMinutes()).padStart(2,"0")}`;
    }

    function renderChangeoverWizard(){
      const body = $("changeoverWizardBody"), progress = $("changeoverWizardProgress");
      if (!body || !progress) return;
      progress.textContent = changeoverWizardStep < 6 ? `${changeoverWizardStep + 1} of 6` : "Estimate";
      const back = changeoverWizardStep > 0 ? `<button type="button" class="secondary" data-wizard-back>Back</button>` : "";
      const nextActions = `<div class="changeoverWizardActions ${changeoverWizardStep === 0 ? "one" : ""}">${back}<button type="submit" class="primary">Next</button></div>`;
      if (changeoverWizardStep === 0 || changeoverWizardStep === 1 || changeoverWizardStep === 5){
        const data = changeoverWizardStep === 0
          ? ["What’s the line speed?","lineSpeed","ft/min"]
          : changeoverWizardStep === 1
            ? ["What’s the footage per roll?","footagePerRoll","ft"]
            : ["How many rolls are left on the order?","rollsLeft","rolls, including the current set"];
        body.innerHTML = `<h2 class="changeoverWizardQuestion">${data[0]}</h2><label class="changeoverWizardField"><input name="${data[1]}" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${String(changeoverWizardAnswers[data[1]]).replace(/&/g,"&amp;").replace(/\"/g,"&quot;")}" aria-describedby="changeoverWizardUnit"><small id="changeoverWizardUnit">${data[2]}</small></label><p class="changeoverWizardError" role="alert"></p>${nextActions}`;
        window.requestAnimationFrame(()=>body.querySelector("input")?.focus());
      } else if (changeoverWizardStep === 2){
        // Choice steps still advance the moment a tile is picked, but Next
        // stays available so an already-correct answer (default or one kept
        // from a previous run) needs only a single confirming click - the
        // same clean Back/Next progression every other step has.
        body.innerHTML = `<h2 class="changeoverWizardQuestion">How many up?</h2><div class="changeoverWizardChoices" role="radiogroup" aria-label="Rolls per winder">${Array.from({length:10},(_,i)=>`<button type="button" class="secondary ${changeoverWizardAnswers.numberUp===i+1?"selected":""}" data-number-up="${i+1}" role="radio" aria-checked="${changeoverWizardAnswers.numberUp===i+1}">${i+1}</button>`).join("")}</div>${nextActions}`;
      } else if (changeoverWizardStep === 3){
        body.innerHTML = `<h2 class="changeoverWizardQuestion">Using both winders?</h2><div class="changeoverWizardChoices binary" role="radiogroup">${[["Yes",true],["No",false]].map(([label,value])=>`<button type="button" class="secondary ${changeoverWizardAnswers.bothWinders===value?"selected":""}" data-both-winders="${value}" role="radio" aria-checked="${changeoverWizardAnswers.bothWinders===value}">${label}</button>`).join("")}</div>${nextActions}`;
      } else if (changeoverWizardStep === 4){
        const options = (count, selected) => Array.from({length:count},(_,i)=>`<option value="${i}" ${Number(selected)===i?"selected":""}>${i}</option>`).join("");
        body.innerHTML = `<h2 class="changeoverWizardQuestion">How long is left on the current set?</h2><div class="changeoverWizardTime"><label>Hours<select name="hours">${options(25,changeoverWizardAnswers.hours)}</select></label><label>Minutes<select name="minutes">${options(60,changeoverWizardAnswers.minutes)}</select></label></div>${nextActions}`;
      } else {
        const estimate = changeoverWizardEstimate();
        if (!estimate){ changeoverWizardStep = 0; renderChangeoverWizard(); return; }
        const rounded = Math.max(0,Math.round(estimate.remainingMinutes));
        const duration = `${Math.floor(rounded/60) ? `${Math.floor(rounded/60)} hr ` : ""}${rounded%60} min remaining`;
        const clock = fmtTime(estimate.estimatedDate);
        body.innerHTML = `<h2 class="changeoverWizardQuestion">Estimated Changeover</h2><div class="changeoverWizardResultTime">${clock}</div><div class="changeoverWizardRemaining">${duration}</div><div class="changeoverWizardSummary">${changeoverWizardAnswers.rollsLeft} rolls • ${estimate.rollsPerSet} rolls/set • ${estimate.futureSets} future sets</div><div class="changeoverWizardActions"><button type="button" class="secondary" data-wizard-adjust>Adjust Answers</button><button type="button" class="primary" data-wizard-use>Use ${clock}</button></div>`;
      }
    }

    function advanceChangeoverWizard(){
      saveChangeoverWizardAnswers();
      changeoverWizardStep = Math.min(6, changeoverWizardStep + 1);
      document.activeElement?.blur();
      renderChangeoverWizard();
    }

    document.querySelectorAll("[data-changeover-wizard-trigger]").forEach(trigger=>trigger.addEventListener("click",event=>{
        event.stopPropagation();
        changeoverWizardStep = 0;
        renderChangeoverWizard();
        $("changeoverWizardDialog")?.showModal();
      }));
    document.querySelectorAll("[data-changeover-close]").forEach(button=>button.addEventListener("click",()=>$("changeoverWizardDialog")?.close()));
    $("changeoverWizardDialog")?.addEventListener("click",event=>{ if (event.target === event.currentTarget) event.currentTarget.close(); });
    $("changeoverWizardForm")?.addEventListener("submit",event=>{
      event.preventDefault();
      const body = $("changeoverWizardBody");
      if (changeoverWizardStep === 0 || changeoverWizardStep === 1 || changeoverWizardStep === 5){
        const input = body?.querySelector("input"), value = Number(input?.value);
        const valid = Number.isFinite(value) && (changeoverWizardStep === 5 ? value >= 0 : value > 0);
        if (!valid){ body.querySelector(".changeoverWizardError").textContent = changeoverWizardStep === 5 ? "Enter zero or more rolls." : "Enter a value greater than zero."; input?.focus(); return; }
        changeoverWizardAnswers[input.name] = input.value;
      } else if (changeoverWizardStep === 4){
        changeoverWizardAnswers.hours = Number(body?.querySelector('[name="hours"]')?.value);
        changeoverWizardAnswers.minutes = Number(body?.querySelector('[name="minutes"]')?.value);
      }
      advanceChangeoverWizard();
    });
    $("changeoverWizardBody")?.addEventListener("click",event=>{
      const button = event.target.closest("button"); if (!button) return;
      if (button.hasAttribute("data-wizard-back")){ changeoverWizardStep = Math.max(0,changeoverWizardStep-1); renderChangeoverWizard(); }
      if (button.hasAttribute("data-number-up")){ changeoverWizardAnswers.numberUp=Number(button.dataset.numberUp); advanceChangeoverWizard(); }
      if (button.hasAttribute("data-both-winders")){ changeoverWizardAnswers.bothWinders=button.dataset.bothWinders==="true"; advanceChangeoverWizard(); }
      if (button.hasAttribute("data-wizard-adjust")){ changeoverWizardStep=0; renderChangeoverWizard(); }
      if (button.hasAttribute("data-wizard-use")){
        const estimate=changeoverWizardEstimate(); if (!estimate) return;
        const input=$("changeoverTime");
        input.value=changeoverWizardTimeValue(estimate.estimatedDate);
        input.dispatchEvent(new Event("input",{bubbles:true}));
        const productionEstimate = buildProductionEstimateFromWizardAnswers();
        if (productionEstimate){
          persistProductionEstimate(productionEstimate);
          renderResinCalculator();
        } else {
          clearProductionEstimate();
        }
        $("changeoverWizardDialog")?.close("use");
      }
    });

    // Wire inputs
    document.querySelectorAll(".gaugeTile").forEach(tile=>{
      tile.addEventListener("click",event=>{
        if(event.target.matches("input")) return;
        tile.querySelector("input")?.focus();
      });
    });
    $("lineRate")?.addEventListener("input",(e)=>{
      if (!acceptNumericInput(e.target, { min: 0, label: "Line rate" }, value => { state.lineRate = value; })) return;
      validateAndCompute({ sync: true });
      saveSession();
    });
    const mobileLineRateReadout = $("mobileLineRateReadout");
    const lineRateInput = $("lineRate");
    const outputGauge = lineRateInput?.closest(".gaugeTile");
    mobileLineRateReadout?.addEventListener("click",event=>{
      event.stopPropagation();
      outputGauge?.classList.add("mobileOutputEditing");
      lineRateInput?.focus();
      lineRateInput?.select();
    });
    lineRateInput?.addEventListener("blur",()=>{
      outputGauge?.classList.remove("mobileOutputEditing");
      syncMobileLineRateReadout();
    });
    lineRateInput?.addEventListener("keydown",event=>{
      if (event.key === "Enter") event.currentTarget.blur();
    });
    $("changeoverTime")?.addEventListener("input",(e)=>{
      state.changeoverTime = e.target.value || "";
      state.changeoverSetAt = state.changeoverTime ? Date.now() : null;
      syncChangeoverTimeDisplay();
      validateAndCompute({ sync: true });
      saveSession();
    });
    // The input covers the whole tile so every click lands on it, but a
    // native time input only opens its picker when the click lands on its
    // own tiny built-in calendar-icon indicator - everywhere else just
    // places a text caret, invisible under this control's opacity:0. That
    // made "click anywhere" effectively "click one small spot". showPicker()
    // opens the picker explicitly regardless of where in the tile was
    // clicked; unsupported browsers just keep today's click-to-focus.
    $("changeoverTime")?.addEventListener("click",(e)=>{
      if (typeof e.currentTarget.showPicker !== "function") return;
      try { e.currentTarget.showPicker(); } catch {}
    });

    // Status bar Output/Changeover: same readout-becomes-input pattern as
    // the Recipe gauge tiles, but always visible instead of living behind
    // the expandable rail stage. Both read/write state.lineRate and
    // state.changeoverTime directly, and mirror the committed value back
    // onto the gauge tiles' own #lineRate/#changeoverTime inputs so the two
    // locations never show different values.
    const workspaceOutputItem = $("workspaceOutputStatus")?.closest(".statusEditableItem");
    const workspaceOutputInput = $("workspaceOutputInput");
    // The .editing class is what styles the revealed input, but it is not what
    // reveals it: these inputs ship with the hidden attribute, and styles.css
    // states [hidden]{display:none!important} once, globally. That !important
    // outranks .editing's plain display, so adding the class alone hides the
    // readout and shows nothing in its place - and focus()/showPicker() then
    // act on a 0x0 box at the viewport origin, which is where the time picker
    // was appearing. The attribute is the source of truth; clear it to edit.
    $("workspaceOutputStatus")?.addEventListener("click",()=>{
      if (!workspaceOutputItem || !workspaceOutputInput) return;
      workspaceOutputInput.value = state.lineRate > 0 ? state.lineRate : "";
      workspaceOutputItem.classList.add("editing");
      workspaceOutputInput.hidden = false;
      workspaceOutputInput.focus();
      workspaceOutputInput.select();
    });
    workspaceOutputInput?.addEventListener("blur",()=>{
      workspaceOutputItem?.classList.remove("editing");
      workspaceOutputInput.hidden = true;
    });
    workspaceOutputInput?.addEventListener("keydown",event=>{
      if (event.key === "Enter") event.currentTarget.blur();
    });
    workspaceOutputInput?.addEventListener("input",(e)=>{
      if (!acceptNumericInput(e.target, { min: 0, label: "Output" }, value => { state.lineRate = value; })) return;
      const lineRateEl = $("lineRate");
      if (lineRateEl) lineRateEl.value = String(state.lineRate);
      syncMobileLineRateReadout();
      validateAndCompute({ sync: true });
      saveSession();
    });

    const workspaceChangeoverItem = $("workspaceChangeoverStatus")?.closest(".statusEditableItem");
    const workspaceChangeoverInput = $("workspaceChangeoverInput");
    $("workspaceChangeoverStatus")?.addEventListener("click",()=>{
      if (!workspaceChangeoverItem || !workspaceChangeoverInput) return;
      workspaceChangeoverInput.value = state.changeoverTime || "";
      workspaceChangeoverItem.classList.add("editing");
      // Unhide before focus/showPicker - see the Output handler above for why.
      // A picker opened on a still-hidden input anchors to nothing.
      workspaceChangeoverInput.hidden = false;
      workspaceChangeoverInput.focus();
      if (typeof workspaceChangeoverInput.showPicker === "function"){
        try { workspaceChangeoverInput.showPicker(); } catch {}
      }
    });
    workspaceChangeoverInput?.addEventListener("blur",()=>{
      workspaceChangeoverItem?.classList.remove("editing");
      workspaceChangeoverInput.hidden = true;
    });
    workspaceChangeoverInput?.addEventListener("input",(e)=>{
      state.changeoverTime = e.target.value || "";
      state.changeoverSetAt = state.changeoverTime ? Date.now() : null;
      const changeoverEl = $("changeoverTime");
      if (changeoverEl) changeoverEl.value = state.changeoverTime;
      syncChangeoverTimeDisplay();
      validateAndCompute({ sync: true });
      saveSession();
    });

    $("themeSel")?.addEventListener("change",(e)=>{
      applyTheme(e.target.value);
      saveSession();
    });

    $("timeFormatSel")?.addEventListener("change",(e)=>{
      applyTimeFormat(e.target.value);
      validateAndCompute({ sync: false });
      saveSession();
    });

    $("desktopRailStyleSel")?.addEventListener("change",(e)=>{
      applyDesktopRailStyle(e.target.value);
      saveSession();
    });

    $("defaultScanActionSel")?.addEventListener("change",(e)=>{
      applyDefaultScanAction(e.target.value);
      saveSession();
    });

    $("recipeLayerOrientationSel")?.addEventListener("change",(e)=>{
      applyRecipeLayerOrientation(e.target.value, { render: true, persist: true });
    });

    $("mobileTimelineAlarmToggle")?.addEventListener("change",async event=>{
      const enabled = !!event.target.checked;
      if (enabled) await primeTimelineAlarm();
      applyMobileTimelineAlarm(enabled);
      validateAndCompute({ sync:false });
      saveSession();
      // Notification permission is requested here, and only here - the
      // operator's own explicit action of turning this on - never
      // automatically at app launch. A denial doesn't undo the toggle: the
      // in-app sound/vibration/banner alarm above still works while Resin
      // Tools is open, only background notifications need this permission.
      if (enabled) await requestNativeTimelineAlarmPermission();
    });

    $("pumpOffAlarmSoundChangeBtn")?.addEventListener("click",async()=>{
      const PumpOffAlarm = nativePumpOffAlarm();
      if (!PumpOffAlarm) return;
      try{
        const result = await PumpOffAlarm.pickAlarmSound({ uri: state.pumpOffAlarmSoundUri || null });
        if (result?.cancelled) return;
        applyPumpOffAlarmSound(result.uri, result.name, state.pumpOffAlarmVibrate);
        saveSession();
        if (lastTimelineFlat) syncNativeTimelineAlarms(lastTimelineFlat, lastTimelineChangeoverDate);
      }catch(error){
        console.error("Pump-off alarm: failed to open the sound picker.", error);
      }
    });

    $("pumpOffAlarmPreviewBtn")?.addEventListener("click",async()=>{
      const PumpOffAlarm = nativePumpOffAlarm();
      if (!PumpOffAlarm) return;
      try{
        await PumpOffAlarm.previewAlarmSound({ uri: state.pumpOffAlarmSoundUri || null, vibrate: state.pumpOffAlarmVibrate !== false });
      }catch(error){
        console.error("Pump-off alarm: failed to preview the alarm sound.", error);
      }
    });

    $("pumpOffAlarmVibrateToggle")?.addEventListener("change",event=>{
      applyPumpOffAlarmSound(state.pumpOffAlarmSoundUri, state.pumpOffAlarmSoundName, !!event.target.checked);
      saveSession();
      if (lastTimelineFlat) syncNativeTimelineAlarms(lastTimelineFlat, lastTimelineChangeoverDate);
    });

    $("prodResinLb")?.addEventListener("input",(e)=>{
      if (!acceptNumericInput(e.target, { min: 0, label: "Production resin" }, value => { state.prodResinLb = value; })) return;
      renderResinCalculator();
      saveSession();
      notifyActiveJobMutation();
    });
    $("scrapResinLb")?.addEventListener("input",(e)=>{
      if (!acceptNumericInput(e.target, { min: 0, label: "Scrap resin" }, value => { state.scrapResinLb = value; })) return;
      renderResinCalculator();
      saveSession();
      notifyActiveJobMutation();
    });
    ["shortActualWeight", "shortTargetFootage", "shortLastGoodWeight"].forEach(id=>{
      $(id)?.addEventListener("input", updateShortFootageCalculator);
    });
    [
      "windingFilmThickness",
      "windingRollWidth",
      "windingUps"
    ].forEach(id=>$(id)?.addEventListener("input", updateWindingTensionCalculator));
    $("windingTensionClear")?.addEventListener("click", clearWindingTensionCalculator);
    [
      "hopperCircumference",
      "hopperUsableHeight",
      "hopperBulkDensity",
      "hopperPolymerDensity",
      "hopperPackingFactor"
    ].forEach(id=>$(id)?.addEventListener("input", updateHopperWeightCalculator));
    [
      "hopperVolumeGallons",
      "hopperVolumeBulkDensity",
      "hopperVolumePolymerDensity",
      "hopperVolumePackingFactor"
    ].forEach(id=>$(id)?.addEventListener("input", updateHopperVolumeWeightCalculator));
    $("resinLookupInput")?.addEventListener("input", updateResinLookup);
    $("resinLookupInput")?.addEventListener("keydown", event=>{
      if (event.key === "ArrowDown" && resinLookupMatches.length){
        event.preventDefault();
        setActiveResinLookupMatch(resinLookupActiveIndex + 1);
      } else if (event.key === "ArrowUp" && resinLookupMatches.length){
        event.preventDefault();
        setActiveResinLookupMatch(resinLookupActiveIndex - 1);
      } else if (event.key === "Enter" && resinLookupActiveIndex >= 0){
        event.preventDefault();
        selectResinLookupMatch(resinLookupMatches[resinLookupActiveIndex]);
      } else if (event.key === "Escape"){
        hideResinLookupSuggestions();
      }
    });
    $("resinLookupInput")?.addEventListener("focus", updateResinLookup);
    $("copyResinDensity")?.addEventListener("click", copyResinLookupDensity);
    $("copyResinBulkDensity")?.addEventListener("click", copyResinLookupBulkDensity);
    document.addEventListener("pointerdown", event=>{
      if (!event.target.closest?.(".resinLookupSearch, .resinLookupSuggestions")) hideResinLookupSuggestions();
    });
    window.addEventListener("resize", hideResinLookupSuggestions);
    window.addEventListener("scroll", event=>{
      const suggestions = $("resinLookupSuggestions");
      if (event.target instanceof Node && suggestions?.contains(event.target)) return;
      hideResinLookupSuggestions();
    }, true);

    const toolTabs = Array.from(document.querySelectorAll(".toolsIndexButton"));
    // Mobile collapses the tab list into a <details> dropdown (desktop keeps
    // the original always-visible list - see styles.css). The summary's
    // label mirrors whichever tab is active regardless of how selection
    // changed (click or arrow-key), but the dropdown itself only closes on
    // an actual click selection, not on arrow-key movement - otherwise
    // arrowing through options while it's open would slam it shut after the
    // very first press, before the operator could see the other choices.
    const toolsIndexDropdown = document.querySelector(".toolsIndexDropdown");
    const toolsIndexDropdownLabel = document.querySelector(".toolsIndexDropdownLabel");
    const mobileToolHeaderLabel = $("mobileToolHeaderLabel");
    function availableToolTabs(){
      return toolTabs.filter(tab=>!isDesktopLayout() || !tab.classList.contains("toolsDesktopHidden"));
    }
    function selectToolPanel(targetId, { focus = false } = {}){
      const availableTabs = availableToolTabs();
      if (!availableTabs.some(tab=>tab.dataset.toolTarget === targetId)) targetId = "shortFootageTool";
      toolTabs.forEach(tab=>{
        const selected = tab.dataset.toolTarget === targetId;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected){
          if (toolsIndexDropdownLabel) toolsIndexDropdownLabel.textContent = tab.textContent;
          if (mobileToolHeaderLabel) mobileToolHeaderLabel.textContent = tab.textContent;
          if (focus) tab.focus();
        }
      });
      document.querySelectorAll(".toolWorkspacePanel").forEach(panel=>{
        panel.hidden = panel.id !== targetId;
      });
      if (!isDesktopLayout()) document.body.dataset.mobileTools = "panel";
    }
    document.querySelectorAll(".mobileToolTile").forEach(tile=>{
      tile.addEventListener("click",()=>selectToolPanel(tile.dataset.mobileToolTarget));
    });
    $("mobileToolsBack")?.addEventListener("click",()=>{ document.body.dataset.mobileTools = "home"; });
    $("appFooterMain")?.addEventListener("click",showMobileWorkspaceHome);
    $("appFooterDisplay")?.addEventListener("click",openDisplaySheet);
    $("desktopDisplayToggle")?.addEventListener("click",openDisplaySheet);
    setupMobileNavHistory();

    /* ------------------------------------------------------------------
     *   Desktop notification center
     * ------------------------------------------------------------------
     * Presentation and navigation only. Every entry rendered here comes from
     * PolynAttentionCenter.derive(attentionFacts), which is a pure function
     * of state the application already validated - so an item disappears the
     * moment its condition clears, re-rendering can never duplicate one, and
     * closing the popover never dismisses anything unresolved. */
    function setupAttentionCenter(){
      const toggle = $("desktopNotificationsToggle");
      const badge = $("desktopNotificationsBadge");
      // The mobile footer bell - same dialog/list/data source as the
      // desktop toggle above (see the shared "notifications" footer sheet),
      // just a second real trigger element that needs its own
      // severity/badge/label kept in sync.
      const mobileToggle = $("appFooterNotifications");
      const mobileBadge = $("mobileNotificationsBadge");
      const announcer = $("desktopNotificationsAnnouncer");
      const list = $("desktopNotificationsList");
      const summaryLine = $("desktopNotificationsSummary");
      const attention = window.PolynAttentionCenter;
      if (!toggle || !list || !attention) return;

      let knownIds = null;
      let announcedKey = "";
      let emphasisTimer = 0;

      // Resolved inside the frame after setWorkspacePanel, because which
      // controls are actually rendered and visible depends on the panel that
      // was just revealed. A control that is hidden, zero-sized or disabled
      // is skipped rather than silently swallowing the focus.
      function focusSoon(resolve){
        requestAnimationFrame(()=>{
          const element = typeof resolve === "function" ? resolve() : resolve;
          if (!usableControl(element)) return;
          try{ element.focus(); }catch(error){ /* control went away */ }
        });
      }
      function usableControl(element){
        return !!element && !element.disabled && element.getClientRects().length > 0;
      }
      // Prefer the control the operator actually has to correct: the field
      // contextual validation already flagged with aria-invalid, then the
      // control that owns this particular condition, then the first usable
      // field in the section. The bell reuses the existing aria-invalid
      // marker rather than keeping its own idea of which field is wrong.
      function responsibleControl(hostId, preferred){
        const host = $(hostId);
        if (!host) return null;
        const find = selector => Array.from(host.querySelectorAll(selector)).find(usableControl) || null;
        return find('[aria-invalid="true"]')
          || (preferred ? find(preferred) : null)
          || find("input:not([type=checkbox]):not([type=radio]), select");
      }

      // On mobile, reassert the Recipe panel after its page has rendered.
      // Native WebViews can defer a <details> toggle while a footer dialog is
      // closing; setting this state again guarantees the destination is the
      // visible mobile workspace before moving focus into it.
      function openRecipeFromAttention(preferred){
        // Timeline-only mode deliberately hides every panel but Timeline.
        // An attention action that asks the operator to correct a recipe
        // cannot leave that isolation enabled, or Recipe is selected but
        // remains hidden by its higher-specificity mobile rule.
        if (!isDesktopLayout() && state.mobileTimelineOnly){
          applyMobileTimelineMode(false);
          saveSession();
        }
        setWorkspacePanel("splitsBlock", { reveal:false });
        setRecipePage("current");
        const panel = $("splitsBlock");
        const focusRecipeControl = ()=>focusSoon(()=>responsibleControl("splitsArea", preferred));
        if (!isDesktopLayout() && panel){
          document.body.dataset.mobileWorkspace = "panel";
          panel.classList.add("mobile-active");
          panel.open = true;
          requestAnimationFrame(()=>{
            panel.scrollIntoView({ behavior:"smooth", block:"start" });
            focusRecipeControl();
          });
          return;
        }
        focusRecipeControl();
      }

      const ATTENTION_ACTIONS = {
        "review-setup": ()=>{
          setWorkspacePanel("splitsBlock", { reveal:true });
          setRecipePage("current");
          if (isDesktopLayout()) focusSoon(()=>$("lineRate"));
        },
        // On desktop the weight fields are only rendered in the matrix's Edit
        // view, so when they are hidden the responsible control is the Edit
        // toggle that reveals them.
        "open-weights": ()=>{
          setWorkspacePanel("splitsBlock", { reveal:true });
          setRecipePage("weights");
          focusSoon(()=>responsibleControl("weightsArea", '[data-weight-view="edit"]'));
        },
        "open-recipe": ()=>{
          openRecipeFromAttention('input[id^="lp_"], input.splitInput');
        },
        // Timeline tracking is edited in Recipe Setup. It needs the Track
        // button, not a resin/percentage field, as its focused correction.
        "track-hoppers": ()=>{
          openRecipeFromAttention(".splitTrackButton");
        },
        // Reuses the tab strip's own page switch, so arriving from the bell
        // leaves the editor in exactly the state clicking "Next" would.
        "open-next-recipe": ()=>{
          setWorkspacePanel("splitsBlock", { reveal:true });
          setRecipePage("next");
          focusSoon(()=>responsibleControl("splitsArea", 'input[id^="lp_"], input.splitInput'));
        },
        // Reuses the existing Reconnect control rather than adding a second
        // retry path, so RT Sync keeps exactly one recovery implementation.
        "retry-sync": ()=>{
          setWorkspacePanel("lineSyncBlock", { reveal:true });
          const retry = $("lineSyncRetryBtn");
          if (retry && !retry.disabled) retry.click();
          focusSoon(()=>retry);
        }
      };

      function severityIcon(severity){
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("class", "desktopNotificationIcon");
        // Distinct outlines, not just distinct colors: a triangle for
        // attention, an octagon for a blocking error.
        const outline = severity === "error"
          ? "M8.6 3h6.8L21 8.6v6.8L15.4 21H8.6L3 15.4V8.6L8.6 3Z"
          : "M12 3.6 21.2 20H2.8L12 3.6Z";
        [outline, "M12 9v4.6", "M12 16.6v.01"].forEach(d=>{
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", d);
          svg.appendChild(path);
        });
        return svg;
      }

      function renderList(summary){
        list.replaceChildren();
        if (!summary.count){
          const empty = document.createElement("p");
          empty.className = "desktopNotificationsEmpty";
          empty.textContent = "Nothing needs attention right now.";
          list.append(empty);
          return;
        }
        summary.items.forEach(item=>{
          const row = document.createElement("div");
          row.className = "desktopNotificationItem";
          row.dataset.severity = item.severity;
          row.setAttribute("role", "listitem");

          const body = document.createElement("div");
          body.className = "desktopNotificationBody";

          const head = document.createElement("div");
          head.className = "desktopNotificationHeadRow";
          const title = document.createElement("strong");
          title.textContent = item.title;
          const tag = document.createElement("span");
          tag.className = "desktopNotificationSeverityTag";
          tag.textContent = item.severityLabel;
          head.append(title, tag);
          body.append(head);

          if (item.message){
            const message = document.createElement("p");
            message.className = "desktopNotificationMessage";
            message.textContent = item.message;
            body.append(message);
          }

          const foot = document.createElement("div");
          foot.className = "desktopNotificationFoot";
          const section = document.createElement("span");
          section.className = "desktopNotificationSection";
          section.textContent = item.section;
          foot.append(section);
          const handler = item.action ? ATTENTION_ACTIONS[item.action.id] : null;
          if (handler){
            const action = document.createElement("button");
            action.type = "button";
            action.className = "desktopNotificationAction";
            action.textContent = item.action.label;
            action.addEventListener("click",()=>{
              closeFooterSheets({ returnFocus:false });
              // A mobile dialog leaves the document in its closing state for
              // this event. Let that settle before changing workspace panels.
              requestAnimationFrame(handler);
            });
            foot.append(action);
          }
          body.append(foot);

          row.append(severityIcon(item.severity), body);
          list.append(row);
        });
      }

      function summaryText(summary){
        if (!summary.count) return "Nothing needs attention";
        const parts = [];
        if (summary.errorCount) parts.push(`${summary.errorCount} blocking`);
        if (summary.warningCount) parts.push(`${summary.warningCount} needing attention`);
        return parts.join(" · ");
      }

      renderAttentionCenter = facts=>{
        const summary = attention.derive(facts);
        const ids = summary.items.map(item=>item.id);
        const label = attention.badgeLabel(summary);

        toggle.dataset.severity = summary.severity;
        toggle.setAttribute("aria-label", label);
        toggle.title = summary.count ? label : "Notifications";
        if (badge){
          badge.hidden = summary.count === 0;
          badge.textContent = summary.count ? String(summary.count) : "";
          badge.dataset.severity = summary.severity;
        }
        // Mobile footer bell mirrors the desktop toggle exactly - same
        // severity/label/badge, driven by the same summary, so the two
        // never drift into showing different counts.
        if (mobileToggle){
          mobileToggle.dataset.severity = summary.severity;
          mobileToggle.setAttribute("aria-label", label);
        }
        if (mobileBadge){
          mobileBadge.hidden = summary.count === 0;
          mobileBadge.textContent = summary.count ? String(summary.count) : "";
          mobileBadge.dataset.severity = summary.severity;
        }
        if (summaryLine) summaryLine.textContent = summaryText(summary);
        renderList(summary);

        // A genuinely new condition gets one short emphasis, never a
        // continuous pulse - and only for an id that was not already present,
        // so re-renders, clock ticks and sync refreshes stay silent. The
        // first render is the operator arriving at conditions that already
        // existed, so it never emphasizes.
        const introduced = knownIds !== null && ids.some(id=>!knownIds.has(id));
        knownIds = new Set(ids);
        if (introduced){
          clearTimeout(emphasisTimer);
          toggle.dataset.attentionNew = "true";
          emphasisTimer = setTimeout(()=>{ delete toggle.dataset.attentionNew; }, 1400);
          if (mobileToggle){
            mobileToggle.dataset.attentionNew = "true";
            setTimeout(()=>{ delete mobileToggle.dataset.attentionNew; }, 1400);
          }
        }
        // Announce only when the set of conditions changes, so a polite live
        // region never repeats itself on every render.
        const key = ids.join("|");
        if (announcer && key !== announcedKey){
          announcedKey = key;
          announcer.textContent = label;
        }
      };

      toggle.addEventListener("click",event=>{
        event.stopPropagation();
        setFooterSheetOpen("notifications", true, event.currentTarget);
      });
      mobileToggle?.addEventListener("click",event=>{
        event.stopPropagation();
        setFooterSheetOpen("notifications", true, event.currentTarget);
      });

      publishAttention();
    }
    setupAttentionCenter();

    $("footerSheetBackdrop")?.addEventListener("click",()=>closeFooterSheets());
    document.addEventListener("pointerdown",event=>{
      if (!isDesktopPopover()) return;
      const [trigger, sheet] = footerSheetPairs()[activeFooterSheetName] || [];
      const anchor = activeFooterSheetTrigger || trigger;
      if (sheet?.contains(event.target) || anchor?.contains(event.target)) return;
      // pointerdown lands before focus moves, so returning focus here would
      // yank it back out of whatever the operator just clicked. Keyboard
      // dismissal (Escape, below) still restores focus to the trigger.
      closeFooterSheets({ returnFocus:false });
    });
    window.addEventListener("resize",()=>{
      if (isDesktopPopover()) positionDesktopPopover();
    });
    document.querySelectorAll(".footerAdminDestination").forEach(button=>{
      button.addEventListener("click",()=>{
        if (button.dataset.adminOnly === "true" && (button.hidden || button.disabled)) return;
        setWorkspacePanel(button.dataset.workspaceTarget, { reveal:true });
      });
    });
    document.addEventListener("keydown",event=>{
      if (!activeFooterSheetName) return;
      if (event.key === "Escape"){
        event.preventDefault();
        closeFooterSheets();
        return;
      }
      if (event.key === "Tab"){
        if (isDesktopPopover()) return;
        const sheet = footerSheetPairs()[activeFooterSheetName]?.[1];
        const focusable = footerSheetFocusable(sheet);
        if (!focusable.length){ event.preventDefault(); sheet?.focus(); return; }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first){ event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last){ event.preventDefault(); first.focus(); }
      }
    });
    toolTabs.forEach(tab=>{
      tab.addEventListener("click", ()=>{
        selectToolPanel(tab.dataset.toolTarget);
        if (toolsIndexDropdown) toolsIndexDropdown.open = false;
      });
      tab.addEventListener("keydown", event=>{
        if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const availableTabs = availableToolTabs();
        const index = availableTabs.indexOf(tab);
        if (index < 0) return;
        let nextIndex = index;
        if (["ArrowDown", "ArrowRight"].includes(event.key)) nextIndex = (index + 1) % availableTabs.length;
        if (["ArrowUp", "ArrowLeft"].includes(event.key)) nextIndex = (index - 1 + availableTabs.length) % availableTabs.length;
        if (event.key === "Home") nextIndex = 0;
        if (event.key === "End") nextIndex = availableTabs.length - 1;
        selectToolPanel(availableTabs[nextIndex].dataset.toolTarget, { focus: true });
      });
    });
    $("resetTrackingBtn")?.addEventListener("click", resetTracking);
    document.querySelectorAll(".workspaceNavButton").forEach(button=>{
      // Notes is a mobile-only side section, not a primary workspace: don't
      // let it become the restored-on-reload panel (loadWorkspacePreference
      // would reject the id anyway, but this avoids the churn).
      const persist = button.id !== "workspaceNavNotes";
      button.addEventListener("click",()=>setWorkspacePanel(button.dataset.workspaceTarget, { reveal: true, persist }));
    });
    $("workspaceIdentityButton")?.addEventListener("click",()=>{
      setWorkspacePanel("lineSyncBlock", { reveal:true });
    });
    hookWorkspaceNavMore();
    document.querySelectorAll(".workspaceContent > .workspacePanel > summary").forEach(summary=>{
      summary.addEventListener("click",event=>{
        const timelineLockedOpen = state.mobileTimelineOnly && summary.closest("#resultsBlock") && !isDesktopLayout();
        const mobilePanel = summary.closest(".workspacePanel");
        if (mobilePanel && !isDesktopLayout() && document.body.dataset.mobileWorkspace === "panel"){
          event.preventDefault();
          return;
        }
        if (isDesktopLayout() || timelineLockedOpen) event.preventDefault();
      });
    });
    window.addEventListener("resize", syncWorkspaceForViewport);
    // Structural re-render is driven by the breakpoint lists themselves, not
    // by this resize handler - see syncLayoutMode. Wiring it here keeps all
    // responsive handling in one place instead of adding a second system.
    watchLayoutMode();
    setInterval(updateChangeoverCountdown, 30000);
    document.addEventListener("click",event=>{
      if (toolsIndexDropdown?.open && !toolsIndexDropdown.contains(event.target)) toolsIndexDropdown.open = false;
      document.querySelectorAll(".toolInfoGuide[open]").forEach(guide=>{
        if (!guide.contains(event.target)) guide.open = false;
      });
      document.querySelectorAll(".hopperGeometryPopover[open]").forEach(popover=>{
        if (!popover.contains(event.target)) popover.open = false;
      });
    });
    document.addEventListener("keydown",event=>{
      if (event.key === "Escape" && toolsIndexDropdown?.open){
        toolsIndexDropdown.open = false;
        toolsIndexDropdown.querySelector(":scope > summary")?.focus();
      }
      if (event.key === "Escape"){
        document.querySelectorAll(".toolInfoGuide[open]").forEach(guide=>{
          guide.open = false;
          guide.querySelector(":scope > summary")?.focus();
        });
        document.querySelectorAll(".hopperGeometryPopover[open]").forEach(popover=>{
          popover.open = false;
          popover.querySelector(":scope > summary")?.focus();
        });
      }
    });

    // Recipe buttons
    $("saveConfigBtn")?.addEventListener("click", saveNamedConfig);
    $("loadConfigBtn")?.addEventListener("click", loadSelectedConfig);
    $("renameConfigBtn")?.addEventListener("click", renameSelectedConfig);
    $("deleteConfigBtn")?.addEventListener("click", deleteSelectedConfig);
    $("exportConfigBtn")?.addEventListener("click", exportSelectedConfig);
    $("importConfigBtn")?.addEventListener("click", ()=>showImportUI(true));
    $("cancelImportBtn")?.addEventListener("click", ()=>{ showImportUI(false); const ij=$("importJson"); if (ij) ij.value=""; });
    $("doImportBtn")?.addEventListener("click", doImport);

    // Init
    (function init(){

      // Publish the shell before any renderer chooses/builds its structural
      // branch. syncLayoutMode keeps it current on later media-query changes.
      applyShellAttribute();
      applyRecipeLayerOrientation(loadRecipeLayerOrientation());
      ensureLayers();
      placeProductionControlsForLayout();

      const restored = loadSession();
      if (!restored){
        applyDensity("comfort");
        applyTheme("industrial-slate");
        applyTimeFormat("12");
        applyDefaultScanAction("ask");
        applySurfaceStyle(defaultSurfaceStyle());
        rebuildUIFromState();
      }

      activeWorkspaceId = loadWorkspacePreference();
      if (activeWorkspaceId === "lineSetupBlock") activeWorkspaceId = "splitsBlock";
      // A phone always starts at the tile home. Desktop keeps restoring the
      // most recently used workspace through activeWorkspaceId.
      if (!isDesktopLayout()) showMobileWorkspaceHome();
      applyMobileTimelineMode(state.mobileTimelineOnly);
      // Record the mode the initial render already produced, and publish it
      // for CSS. rerender:false because the DOM was just built correctly by
      // the boot path - only later boundary crossings need a rebuild.
      syncLayoutMode({ rerender:false });
      syncWorkspaceForViewport();
      hookDetailsPersistence();
      hookMobileAccordion();
      hookCustomToggles();
      hookRecipePageTabs();
      hookRecipeViewToggle();
      hookRecipeInfoLegend();
      hookTimelineInfoGuide();
      hookLineSyncInfoGuide();
      hookTimelineViewTabs();
      hookTimelineDisplaySheet();
      // Sync toggle UI after restore
      syncToggleUI("showPumpOffToggle", !!state.showPumpOffTracked);
      applyTimelineDisplayPrefs();

      refreshConfigDropdown();

      const selVal = $("savedConfigs")?.value;
      if (selVal && selVal !== "— none saved —"){
        const cn = $("configName");
        if (cn) cn.value = selVal;
      }

      // Ensure theme/logo applied even after restore
      applyTheme(state.theme || "industrial-slate");
      applyTimeFormat(state.timeFormat || "12");
      applyDesktopRailStyle(state.desktopRailStyle || "filled");
      applyDefaultScanAction(state.defaultScanAction || "ask");
      applyRecipeLayerOrientation(state.recipeLayerOrientation);
      applySurfaceStyle(state.surfaceStyle || defaultSurfaceStyle());
      applyMobileTileStyle("minimal");
      applyMobileBackgroundStyle("theme-native");
      applyMobileTimelineAlarm(!!state.mobileTimelineAlarm);
      applyPumpOffAlarmSound(state.pumpOffAlarmSoundUri, state.pumpOffAlarmSoundName, state.pumpOffAlarmVibrate);
      saveSession();
      connectStationBridge();
      connectStationCommands();
      setupLineSync();

      // Timeline clock: makes card status/relative time advance with real
      // time between data changes (see refreshTimelinePresentation's own
      // comment for why this doesn't just call validateAndCompute). Started
      // once here, not per Timeline visit, so navigating in and out of
      // Timeline can never stack up duplicate intervals.
      startTimelineTicker();
      checkNativePumpOffAlarmLaunch();

      // Foreground/resume: force one immediate, correct refresh rather than
      // waiting for the next tick, and reconcile native alarms (covers a
      // notification firing, a schedule changing while backgrounded, or a
      // completely fresh device that never got today's schedule at all).
      window.Capacitor?.Plugins?.App?.addListener?.("appStateChange", ({ isActive })=>{
        if (!isActive) return;
        refreshTimelinePresentation();
        checkNativePumpOffAlarmLaunch();
        if (lastTimelineFlat) syncNativeTimelineAlarms(lastTimelineFlat, lastTimelineChangeoverDate);
      });
      // Ordinary browser tabs get suspended/throttled the same way, without
      // Capacitor's own appStateChange event - this keeps the website
      // correct after returning to a backgrounded tab too.
      document.addEventListener("visibilitychange", ()=>{
        if (!document.hidden) refreshTimelinePresentation();
      });
    })();

})();
