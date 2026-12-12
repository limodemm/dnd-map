
  import {campAllowed,remainingCampHours,campCompletionHour,campControlState,elapsedWorldTime,campWaitLabel,campClockDiagnostic} from './sheet-rest-clock.mjs?v=64.16.3';
  import {decode,cleanState} from './sheet-model.mjs?v=64.15.1';
  import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
  import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
  import { getDatabase, ref, set, get, update, onValue, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js";

  // Настройки Firebase
  const firebaseConfig = {
    apiKey: "AIzaSyAnH35p8TJPBOyE18omlEbMrdr1RedbNIc",
    authDomain: "dnd-map-b6d21.firebaseapp.com",
    databaseURL: "https://dnd-map-b6d21-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "dnd-map-b6d21",
    storageBucket: "dnd-map-b6d21.firebasestorage.app",
    messagingSenderId: "1012046242037",
    appId: "1:1012046242037:web:7cb1db3ab10beaf66aa5bc"
  };

  // Параметры синхронизации маршрута и обводки доступны всем обработчикам,
  // включая ожидание прибытия, вне зависимости от локальной области видимости.
  window.routeLineDashStep = 18;
  window.routeLineRevealFadeDuration = 220;
  window.routeLineFirstDashDelay = 240;
  window.routeLineDashAcceleration = 1.5;
  window.routeLineMinimumDashDelay = 120;
  window.settlementTraceDashInterval = 95;

  // Единая шкала времени Firebase. Все клиенты сравнивают локальные часы
  // с серверным временем, чтобы запуск маршрута не зависел от часов устройства.
  let firebaseServerTimeOffset = 0;
  let firebaseServerTimeOffsetReady = false;
  let firebaseServerConnected = false;
  let firebaseServerOffsetReceived = false;
  let resolveFirebaseServerTimeOffsetReady;
  const firebaseServerTimeOffsetPromise = new Promise(resolve => {
    resolveFirebaseServerTimeOffsetReady = resolve;
  });
  window.getRouteSynchronizedNow = () => Date.now() + firebaseServerTimeOffset;

  function tryResolveFirebaseServerTimeOffsetReady() {
    // Начальный снимок .info/serverTimeOffset иногда содержит null/0 ещё до
    // установления соединения. Не считаем его готовой синхронизацией часов:
    // ждём одновременно подтверждённое соединение и числовой offset.
    if (firebaseServerTimeOffsetReady || !firebaseServerConnected || !firebaseServerOffsetReceived) return;
    firebaseServerTimeOffsetReady = true;
    resolveFirebaseServerTimeOffsetReady();
  }

  // Подключение Firebase
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const database = getDatabase(app);
  onValue(ref(database, ".info/connected"), snapshot => {
    firebaseServerConnected = snapshot.val() === true;
    tryResolveFirebaseServerTimeOffsetReady();
  });
  onValue(ref(database, ".info/serverTimeOffset"), snapshot => {
    const rawOffset = snapshot.val();
    if (rawOffset === null || rawOffset === undefined) return;
    const offset = Number(rawOffset);
    if (!Number.isFinite(offset)) return;
    firebaseServerTimeOffset = offset;
    firebaseServerOffsetReceived = true;
    tryResolveFirebaseServerTimeOffsetReady();
  });

  // Глобальное состояние поселений. Оно хранится на window, чтобы все
  // обработчики и вложенные функции карты обращались к одному экземпляру.
  window.settlementAreas = window.settlementAreas || [];
  // Маршрут может загрузиться из Firebase раньше геометрии городов.
  // Не считаем пустой массив признаком того, что поселений действительно нет.
  window.settlementAreasLoaded = false;
  // Отдельные невидимые зоны труднопроходимой местности.
  window.terrainAreas = window.terrainAreas || [];
  window.settlementDrawingMode = null;
  window.settlementDraft = [];
  window.settlementDraftLine = null;
  window.settlementPointerDown = false;
  window.settlementToolbar = null;
  window.settlementListenerStarted = false;
  window.settlementContourEditorActive = false;
  window.handleSettlementContourEditorMapClick = null;
  window.routeDestinationCityId = null;
  window.routeDestinationBoundaryPoint = null;
  window.routeDestinationApproachPoint = null;
  window.routeIntermediateCityIds = [];
  // История точек возврата перед входом в каждое промежуточное поселение.
  // Нужна, чтобы возврат от второго поселения сохранял первое.
  window.routeIntermediateSettlementUndoSnapshots = [];

// UID ведущего. Используется только для разграничения прав.
  const GAME_MASTER_UIDS = [
    "qxdgnWhXmQeqHTLPMI3q8EK60Fi2", // ПК
    "Aw1ZpgzM3yQohnAPqGSY2moXc1z1"  // Телефон
  ];

// =====================================
  // СИСТЕМА ОБЩЕГО МАРКЕРА ОТРЯДА
  // =====================================

  // Начальные координаты отряда.
  // Позже заменим их на точное место на карте.
  const partyStartPosition = {
    lat: 2450,
    lng: 3200
  };

let partyMarker = null;
let partyListenerStarted = false;
window.routeMode = false;
window.routeAnimationPublished = false;
window.routeEditingConfirmedRoute = false;

  // Внешний вид маркера отряда с адаптацией под масштаб карты
function getPartyIconSize() {
  const minZoom = map.getMinZoom();
  const maxZoom = map.getMaxZoom();
  const zoom = map.getZoom();

  const progress = maxZoom > minZoom ? (zoom - minZoom) / (maxZoom - minZoom) : 0;

  if (progress <= 1 / 3) return 31;
  if (progress <= 2 / 3) return 36;
  return 43;
}

function createPartyIcon() {
  const size = getPartyIconSize();

  return L.divIcon({
    className: "party-marker-icon",
    html: `<img src="party.png" alt="" draggable="false" style="display:block;width:${size}px;height:${size}px;transform-origin:50% 50%;transition:transform 250ms linear;pointer-events:none;">`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2]
  });
}

let partyIcon = createPartyIcon();

  // Время начала загрузки этой страницы. Нужно, чтобы не пропустить
  // маршрут, который подтвердили во время подключения Firebase.
  const sharedRoutePageStartedAt = Date.now();

  // Подключение общего положения отряда
  async function initializeParty() {
    if (partyListenerStarted) return;
    partyListenerStarted = true;

    const partyRef = ref(database, "party/state");
    const sharedRouteRef = ref(database, "party/route");
    const restClockRef=ref(database,"characterSheetsV1/longRestClock");
    window.dndLongRestClockReady=false;
    window.dndLongRestClock=null;
    window.dndLongRestClockError=null;
    let restClockRevision=0;
    function applyRestClock(snapshot){
      restClockRevision++;
      const clock=snapshot.val();
      if(clock!==null&&(!Number.isFinite(clock.completedHour)||clock.completedHour<0)){
        window.dndLongRestClockReady=false;
        window.dndLongRestClockError="invalid";
      }else{
        window.dndLongRestClock=clock;
        window.dndLongRestClockReady=true;
        window.dndLongRestClockError=null;
      }
      window.refreshCampControls?.();
    }
    function failRestClock(error){
      restClockRevision++;
      window.dndLongRestClockReady=false;
      window.dndLongRestClockError=/permission.?denied/i.test(String(error?.code||error?.message||error))?"permission":"network";
      window.refreshCampControls?.();
      console.warn("Не удалось прочитать часы продолжительного отдыха",error);
    }
    let restClockRefresh=null;
    let restClockRetryStop=null;
    const listenRestClock=()=>{
      if(restClockRetryStop)restClockRetryStop();
      restClockRetryStop=onValue(restClockRef,applyRestClock,error=>{
        restClockRetryStop=null;failRestClock(error);
      });
    };
    listenRestClock();
    window.refreshLongRestClock=async function(){
      if(restClockRefresh)return restClockRefresh;
      const revision=restClockRevision;
      const wasUnavailable=!window.dndLongRestClockReady;
      const job=(async()=>{
        if(!firebaseServerConnected||!window.dndFirebase?.ready)throw Error("Нет связи с Firebase");
        try{
          const snapshot=await get(restClockRef);
          // A listener may have delivered a newer clock during the read.
          if(revision===restClockRevision)applyRestClock(snapshot);
          if(wasUnavailable&&window.dndLongRestClockReady&&!restClockRetryStop)listenRestClock();
        }catch(error){if(revision===restClockRevision)failRestClock(error);throw error;}
        return window.dndLongRestClock;
      })();
      restClockRefresh=job;
      try{return await job;}finally{if(restClockRefresh===job)restClockRefresh=null;}
    };
    // Time skips only modify the committed movement clock. Do not publish a
    // stale copy of the entire movement or optimistically unlock the camp.
    window.publishPartyElapsedTime=async function(expected,hours,untilCamp=false){
      if(!window.dndFirebase?.ready||!window.dndFirebase.uid||!firebaseServerConnected)throw Error("Нет связи с Firebase");
      await firebaseServerTimeOffsetPromise;
      const uid=window.dndFirebase.uid;
      const clock=untilCamp?await window.refreshLongRestClock():null;
      if(untilCamp&&!window.dndLongRestClockReady)throw Error("Часы долгого отдыха не прочитаны");
      const movementRef=ref(database,"party/route/movement");
      const result=await runTransaction(movementRef,current=>{
        if(!current||current.status!=="paused"||current.campEncounter||current.travelEvent||
          window.dndFirebase?.uid!==uid||
          Number(current.routeStartedAt)!==Number(expected.routeStartedAt)||
          Math.abs((Number(current.startDistance)||0)-(Number(expected.startDistance)||0))>.001||
          (Number(current.worldTimeHours)||0)!==expected.worldTimeHours)return;
        const now=Number(current.worldTimeHours)||0;
        const next=elapsedWorldTime(now,hours,clock,untilCamp);
        if(next===null)return;
        return {...current,worldTimeHours:next,startedAt:null,updatedAt:window.getRouteSynchronizedNow(),updatedBy:uid};
      },{applyLocally:false});
      if(!result.committed)throw Error("Время или состояние отряда изменилось. Открой часы снова.");
      return result.snapshot.val();
    };
    window.readCampMovement=async function(){
      if(!firebaseServerConnected||!window.dndFirebase?.isGameMaster)throw Error("Нет связи или доступа мастера");
      return (await get(ref(database,"party/route/movement"))).val();
    };
    window.closeLegacyCampMovement=async function(event){
      if(!window.dndFirebase?.isGameMaster||!firebaseServerConnected)throw Error("Нет связи или доступа мастера");
      const result=await runTransaction(ref(database,"party/route/movement"),current=>{
        if(!current?.campEncounter)return;
        if(event.restRequestId||current.campEncounter.restRequestId||current.campEncounter.id!==event.id)return;
        return {...current,campEncounter:null,startedAt:null,status:"paused",updatedAt:window.getRouteSynchronizedNow(),updatedBy:window.dndFirebase.uid};
      },{applyLocally:false});
      if(!result.committed)throw Error("Событие уже завершено или изменилось");
      return result.snapshot.val();
    };
    const eligibilityJobs=new Map();
    window.prepareCampRecovery=async function(event){
      if(!window.dndFirebase?.isGameMaster||!firebaseServerConnected)throw Error("Нет связи с Firebase");
      const id=event?.restRequestId;
      if(!id||! /^[A-Za-z0-9_-]{1,200}$/.test(id))throw Error("Нет идентификатора отдыха");
      if(eligibilityJobs.has(id))return eligibilityJobs.get(id);
      const job=(async()=>{
        const target=ref(database,"characterSheetsV1/campEligibility/"+id);
        const existing=await get(target);
        if(existing.exists())return existing.val();
        const profiles=(await get(ref(database,"characterSheetsV1/profiles"))).val()||{};
        const eligible=await Promise.all(Object.entries(profiles).map(async([uid,record])=>{
          const p=decode(record)?.value;if(!p)throw Error("Некорректный лист персонажа");
          const raw=(await get(ref(database,"characterSheetsV1/states/"+uid))).val();
          const parsed=decode(raw,p);if(raw!==null&&!parsed)throw Error("Некорректное состояние персонажа");
          const state=parsed?.value||cleanState(null,p);
          return state.hp!==null&&state.hp>0?uid:null;
        }));
        const value=JSON.stringify(eligible.filter(Boolean).sort());
        const result=await runTransaction(target,old=>old===null?value:undefined,{applyLocally:false});
        if(!result.snapshot.exists())throw Error("Не удалось зафиксировать состояние отряда");
        return result.snapshot.val();
      })();
      eligibilityJobs.set(id,job);
      try{return await job;}finally{eligibilityJobs.delete(id);}
    };
    // Состояние движения хранится внутри уже разрешённого узла party/route.
    // Отдельный party/movement запрещён текущими правилами Firebase Database.
    window.publishPartyPlaybackState = async function(movement, sheetRest = null, startCamp = false) {
      if (!window.dndFirebase || !window.dndFirebase.ready || !window.dndFirebase.uid) {
        throw new Error("Firebase ещё не готов");
      }
      await firebaseServerTimeOffsetPromise;
      if(window.partyPlaybackState?.campEncounter&&!Object.hasOwn(movement,"campEncounter"))throw Error("Сначала завершите событие лагеря");
      const movementPayload = {
          // Метаданные расчёта привалов должны переживать любые последующие
          // Play/Pause и автоматические остановки, а не только запись лагеря.
          restElapsedCarryUnits: Math.max(0, Number(window.routeRestElapsedCarryUnits) || 0),
          forcedSegments: Array.isArray(window.routeForcedSegments)
            ? window.routeForcedSegments.map(segment => ({ ...segment })) : [],
          forcedMarchStartDistance: Math.max(0, Number(window.routeForcedMarchStartDistance) || 0),
          forcedMarchStartUnits: Math.max(0, Number(window.routeForcedMarchStartUnits) || 0),
          forcedMarchEpochStartDistance: Math.max(0, Number(window.routeForcedMarchEpochStartDistance) || 0),
          travelElapsedHours: Number(window.partyPlaybackState && window.partyPlaybackState.travelElapsedHours) || 0,
          travelEventBlockStartHour: Number(window.partyPlaybackState && window.partyPlaybackState.travelEventBlockStartHour) || 0,
          travelEventChecksCount: Number(window.partyPlaybackState && window.partyPlaybackState.travelEventChecksCount) || 0,
          travelEventCheckIndex: Number(window.partyPlaybackState && window.partyPlaybackState.travelEventCheckIndex) || 0,
          nextTravelEventAtHour: Number(window.partyPlaybackState && window.partyPlaybackState.nextTravelEventAtHour) || null,
          travelEvent: window.partyPlaybackState && window.partyPlaybackState.travelEvent || null,
          ...movement,
          updatedAt: window.getRouteSynchronizedNow(),
          updatedBy: window.dndFirebase.uid
      };
      // Pending-night updates use transactions so late loot writes cannot reopen a finished camp.
      if(movementPayload.campEncounter?.restRequestId){
        if(!firebaseServerConnected)throw Error("Нет связи с Firebase");
        const event=movementPayload.campEncounter;
        const movementRef=ref(database,"party/route/movement");
        if(startCamp){
          const [clock,confirmation]=await Promise.all([get(restClockRef),get(ref(database,"party/route/actionConfirmation"))]);
          const request=confirmation.val();
          if(request?.id!==event.restRequestId||request.status!=="resolved"||request.answer!=="yes"||request.action!=="camp"||request.resolvedBy!==window.dndFirebase.uid)throw Error("Подтверждение лагеря изменилось");
          if(!campAllowed({ready:true,clock:clock.val(),now:event.startHour}))throw Error("До ночлега ещё не прошло 16 часов");
          const result=await runTransaction(movementRef,current=>{
            if(!current||current.campEncounter||current.travelEvent||current.status!=="paused"||
              (Number(current.worldTimeHours)||0)!==event.startHour||
              Math.abs((Number(current.startDistance)||0)-(Number(movementPayload.startDistance)||0))>.001||
              Number(current.routeStartedAt)!==Number(movementPayload.routeStartedAt))return;
            return {...current,campEncounter:event,status:"paused",startedAt:null,updatedAt:movementPayload.updatedAt,updatedBy:movementPayload.updatedBy};
          },{applyLocally:false});
          if(!result.committed)throw Error("Состояние отряда изменилось. Повтори действие.");
          return result.snapshot.val();
        }
        if(!window.dndFirebase.isGameMaster)throw Error("Событие редактирует мастер");
        const result=await runTransaction(movementRef,current=>{
          if(current?.campEncounter?.restRequestId!==event.restRequestId||
            current.campEncounter.startHour!==event.startHour)return;
          return {...current,campEncounter:event,updatedAt:movementPayload.updatedAt,updatedBy:movementPayload.updatedBy};
        },{applyLocally:false});
        if(!result.committed)throw Error("Событие уже завершено или изменилось");
        return result.snapshot.val();
      }
      if(sheetRest?.kind==="long"){
        if(!window.dndFirebase.isGameMaster||!firebaseServerConnected)throw Error("Отдых завершает мастер при наличии связи");
        const id=sheetRest.id;
        if(!/^[A-Za-z0-9_-]{1,200}$/.test(id)||!Number.isFinite(sheetRest.gameHour))throw Error("Некорректное завершение отдыха");
        await update(ref(database),{
          "party/route/movement":movementPayload,
          ["characterSheetsV1/restEvents/"+id]:{
            kind:"long",completedAt:serverTimestamp(),confirmedBy:window.dndFirebase.uid,
            gameHour:sheetRest.gameHour,eligibleUids:sheetRest.eligibleUids
          },
          "characterSheetsV1/longRestClock":{completedHour:sheetRest.gameHour,eventId:id}
        });
        return;
      }
      if (sheetRest && /^[A-Za-z0-9_-]{1,200}$/.test(sheetRest.id)) {
        try {
          await update(ref(database), {
            "party/route/movement": movementPayload,
            ["characterSheetsV1/restEvents/" + sheetRest.id]: {
              kind: sheetRest.kind,
              completedAt: serverTimestamp(),
              confirmedBy: window.dndFirebase.uid
            }
          });
          return;
        } catch (error) {
          // Old rules must not break the existing travel/rest functionality.
          if (!String(error?.code || error?.message || "").toLowerCase().includes("permission_denied")) throw error;
          await update(sharedRouteRef, { movement: movementPayload });
          console.warn("Отдых сохранён, но листы персонажей не восстановлены: проверь правила V64.2.", error);
          alert("Отдых отряда сохранён. Ячейки не восстановлены автоматически: нужны правила Firebase V64.2.");
          return;
        }
      }
      await update(sharedRouteRef, { movement: movementPayload });
    };

    const actionConfirmationRef = ref(database, "party/route/actionConfirmation");
    window.publishCampSafetyMode = async function(mode) {
      if (!window.dndFirebase || !window.dndFirebase.ready || !window.dndFirebase.uid) {
        throw new Error("Firebase ещё не готов");
      }
      await firebaseServerTimeOffsetPromise;
      await update(sharedRouteRef, { campSafety: mode === "safe" ? "safe" : "unsafe" });
    };

    window.publishPartyActionConfirmation = async function(action, campSafety) {
      if (!window.dndFirebase || !window.dndFirebase.ready || !window.dndFirebase.uid) {
        throw new Error("Firebase ещё не готов");
      }
      if (!["camp", "fire"].includes(action)) throw new Error("Неизвестное действие отдыха");
      if(window.partyPlaybackState?.campEncounter||window.partyPlaybackState?.travelEvent)throw Error("Сначала завершите событие");
      if(action==="camp"&&!window.canStartPartyCamp?.())throw Error("Продолжительный отдых пока недоступен");
      await firebaseServerTimeOffsetPromise;
      const now = window.getRouteSynchronizedNow();
      const request = {
        id: String(now) + "_" + window.dndFirebase.uid,
        action,
        ...(action === "camp" ? { campSafety: campSafety === "safe" ? "safe" : "unsafe" } : {}),
        movementSnapshot: arguments.length > 2 && arguments[2] ? arguments[2] : null,
        status: "pending",
        createdAt: now,
        createdBy: window.dndFirebase.uid
      };
      const result = await runTransaction(actionConfirmationRef, current => {
        if (current && current.status === "pending" &&
            now - (Number(current.createdAt) || 0) < 120000) return;
        return request;
      });
      if (!result.committed && result.snapshot.exists()) {
        // Если другой игрок уже открыл подтверждение, показываем всем именно его.
        if (typeof window.applyPartyActionConfirmation === "function") {
          window.applyPartyActionConfirmation(result.snapshot.val());
        }
      }
      return result.committed;
    };

    window.resolvePartyActionConfirmation = async function(requestId, answer) {
      if (!window.dndFirebase || !window.dndFirebase.ready || !window.dndFirebase.uid) {
        throw new Error("Firebase ещё не готов");
      }
      if (!["yes", "no"].includes(answer)) return false;
      await firebaseServerTimeOffsetPromise;
      const resolvedAt = window.getRouteSynchronizedNow();
      const result = await runTransaction(actionConfirmationRef, current => {
        if (!current || String(current.id) !== String(requestId) || current.status !== "pending") return;
        return {
          ...current,
          status: "resolved",
          answer,
          resolvedAt,
          resolvedBy: window.dndFirebase.uid
        };
      });
      return Boolean(result.committed && result.snapshot.exists() &&
        String(result.snapshot.val().id) === String(requestId) &&
        result.snapshot.val().answer === answer &&
        result.snapshot.val().resolvedBy === window.dndFirebase.uid);
    };

    let firstSharedRouteSnapshot = true;
    let lastSharedRouteEventId = null;
    // Firebase может вызвать обработчик несколько раз, пока часы ещё
    // синхронизируются. Сериализуем обработку снимков, чтобы старый снимок
    // не применился поверх более нового после завершения await.
    let sharedRouteSnapshotQueue = Promise.resolve();

    function applySharedRouteData(data) {
      // Синхронизация времени уже завершена обработчиком снимка ниже.
      // Не делаем здесь второй await: он не нужен и усложняет порядок событий.
      if (typeof window.applySynchronizedPartyRoute !== "function") {
        // Модуль Firebase и основной скрипт имеют разные области видимости.
        // Поэтому ожидающие данные храним на window, а не в локальной let.
        window.pendingSharedRouteData = data;
        if (data && data.movement) window.pendingSharedPartyMovement = data.movement;
        return;
      }

      window.applySynchronizedPartyRoute(data);
      if ((Array.isArray(data.intermediateSettlementIds) && data.intermediateSettlementIds.length) || data.destinationSettlementId) {
        waitForRouteRevealThenTraceSettlements(data);
      }
      window.updateRouteLine(null);
      // Состояние движения применяем только после перерисовки новой геометрии
      // и запуска начального поворота — иначе paused-снимок мгновенно ставит
      // маркер в целевой угол и уничтожает саму анимацию.
      const movementToRestore = (data && data.movement) ||
        window.pendingSharedPartyMovement || window.partyPlaybackState;
      if (movementToRestore && typeof window.applyPartyPlaybackState === "function" &&
          Number(movementToRestore.routeStartedAt) === Number(window.routePlaybackRouteStartedAt)) {
        window.applyPartyPlaybackState(movementToRestore);
        window.pendingSharedPartyMovement = null;
      }
      if (data.restoreStaticSettlementOutlines) {
        requestAnimationFrame(() => {
          if (typeof window.restoreStaticSettlementOutlinesAfterReload === "function") {
            window.restoreStaticSettlementOutlinesAfterReload(movementToRestore);
          }
        });
      }
    }

    onValue(sharedRouteRef, function(snapshot) {
      sharedRouteSnapshotQueue = sharedRouteSnapshotQueue.then(async function() {
      // Даже проверка первого снимка должна использовать уже полученную
      // поправку серверного времени, иначе можно ошибочно отбросить событие.
      await firebaseServerTimeOffsetPromise;
      const data = snapshot.val();

      if (data && data.campSafety) {
        if (typeof window.applyCampSafetyMode === "function") {
          window.applyCampSafetyMode(data.campSafety);
        } else {
          window.pendingSharedCampSafety = data.campSafety;
        }
      }

      if (typeof window.applyPartyActionConfirmation === "function") {
        window.applyPartyActionConfirmation(data && data.actionConfirmation ? data.actionConfirmation : null);
      }

      // Обновления движения могут приходить для того же маршрута, поэтому
      // применяем их до проверки eventId (сам маршрут при этом не переигрываем).
      if (data && data.movement) {
        // Первый Firebase-снимок может прийти раньше, чем основной скрипт
        // объявит applyPartyPlaybackState. Не теряем движение в этом случае.
        window.pendingSharedPartyMovement = data.movement;
        if (typeof window.applyPartyPlaybackState === "function") {
          window.applyPartyPlaybackState(data.movement);
        }
        if (data.movement.campEncounter && typeof window.showCampEncounterResult === "function") {
          window.showCampEncounterResult(data.movement.campEncounter);
        } else if (typeof window.closeCampEncounterOverlay === "function") {
          window.closeCampEncounterOverlay();
        }
      }

      if (firstSharedRouteSnapshot) {
        firstSharedRouteSnapshot = false;

        // Пустой первый снимок — обычная ситуация: следующие обновления
        // должны обрабатываться как новые маршруты.
        if (!data || !Array.isArray(data.points)) return;

        // Старый маршрут из базы не нужно проигрывать после перезагрузки.
        // Но если первый снимок уже содержит маршрут, созданный после
        // открытия этой страницы, это не старое состояние, а пропущенное
        // обновление во время подключения — его обязательно применяем.
        const eventTimestamp = Number(data.startedAt) > 0
          ? Number(data.startedAt)
          : (data.eventId ? Number(String(data.eventId).split("_")[0]) : NaN);
        const pageStartedAtServer = sharedRoutePageStartedAt + firebaseServerTimeOffset;
        const wasPublishedThisSession = Number.isFinite(eventTimestamp) &&
          eventTimestamp >= pageStartedAtServer - 1000;

        if (!wasPublishedThisSession) {
          // После перезагрузки нельзя отбрасывать подтверждённую геометрию:
          // по ней вычисляется реальное положение отряда из сохранённого
          // movement.startDistance/startedAt. Восстанавливаем маршрут сразу,
          // но считаем линию уже полностью раскрытой, чтобы не проигрывать
          // построение заново и не возвращать жетон к стартовым координатам.
          lastSharedRouteEventId = data.eventId || null;
          applySharedRouteData({
            ...data,
            animationStartIndex: Array.isArray(data.points) ? data.points.length : 0,
            animationStartDistance: Number.POSITIVE_INFINITY,
            restoreStaticSettlementOutlines: true
          });
          return;
        }
      }

      if (!data || !Array.isArray(data.points)) return;

      const eventId = data.eventId ? String(data.eventId) : null;
      if (eventId && eventId === lastSharedRouteEventId) return;
      lastSharedRouteEventId = eventId;

      applySharedRouteData(data);
      }).catch(function(error) {
        console.error("Ошибка обработки снимка маршрута:", error);
      });
    }, function(error) {
      console.error("Ошибка синхронизации маршрута:", error);
    });

    window.publishPartyRoute = async function(routeData) {
      if(window.partyPlaybackState?.campEncounter||window.partyPlaybackState?.travelEvent)throw Error("Сначала завершите событие");
      if (!window.dndFirebase || !window.dndFirebase.ready || !window.dndFirebase.uid) {
        throw new Error("Firebase ещё не готов");
      }
      // Инициатор тоже ждёт готовности серверных часов, чтобы его локальное
      // воспроизведение и воспроизведение остальных участников шли по одной шкале.
      await firebaseServerTimeOffsetPromise;
      const durationMs = Number(routeData.durationMs) > 0
        ? Number(routeData.durationMs)
        : (typeof window.getRouteRevealDurationForCurrentRoute === "function"
            ? window.getRouteRevealDurationForCurrentRoute() : 5000);
      // Назначаем общий момент старта заранее по синхронизированным часам.
      // Возвращаем прежний запас 800 мс: увеличение до 3000 мс не устранило
      // сбой первого воспроизведения после обновления страницы.
      const sharedStartedAt = window.getRouteSynchronizedNow() + 800;
      const payload = {
        ...routeData,
        durationMs,
        startedAt: sharedStartedAt,
        eventId: Date.now() + "_" + window.dndFirebase.uid
      };
      payload.movement = {
        status: "paused",
        startDistance: Math.max(0, Number(routeData.movementStartDistance) || 0),
        startedAt: null,
        routeStartedAt: sharedStartedAt,
        campRequired: Boolean(routeData.movementCampRequired),
        campHoursElapsed: Math.max(0, Number(routeData.movementCampHoursElapsed) || 0),
        worldTimeHours: Math.max(0, Number(routeData.movementWorldTimeHours) || 0),
        travelElapsedHours: Number(window.partyPlaybackState && window.partyPlaybackState.travelElapsedHours) || 0,
        travelEventBlockStartHour: Number(window.partyPlaybackState && window.partyPlaybackState.travelEventBlockStartHour) || 0,
        travelEventChecksCount: Number(window.partyPlaybackState && window.partyPlaybackState.travelEventChecksCount) || 0,
        travelEventCheckIndex: Number(window.partyPlaybackState && window.partyPlaybackState.travelEventCheckIndex) || 0,
        nextTravelEventAtHour: Number(window.partyPlaybackState && window.partyPlaybackState.nextTravelEventAtHour) || null,
        travelEvent: null,
        updatedAt: window.getRouteSynchronizedNow(),
        updatedBy: window.dndFirebase.uid
      };
      await set(sharedRouteRef, payload);
    };

    try {
      // Проверяем, существует ли уже отряд в базе
      const snapshot = await get(partyRef);

      // Если отряда ещё нет, начальную позицию создаёт только ведущий.
      // Игроки не должны перезаписывать положение отряда при открытии карты.
      if (!snapshot.exists() && GAME_MASTER_UIDS.includes(window.dndFirebase.uid)) {
        await set(partyRef, {
          lat: partyStartPosition.lat,
          lng: partyStartPosition.lng
        });
      }

      // Следим за изменениями положения отряда
      onValue(partyRef, function(snapshot) {
        const position = snapshot.val();

        if (!position) return;
        // Во время общего движения координату задаёт party/route/movement.
        // Если геометрия и движение уже восстановлены, не перезаписываем
        // позицию старой стартовой координатой из party/state. Если маркер
        // ещё не создан, создаём его сразу в вычисленной позиции движения.
        const hasMatchingPlaybackRoute = Boolean(
          window.partyPlaybackState && window.routePlaybackRouteStartedAt &&
          Number(window.partyPlaybackState.routeStartedAt) === Number(window.routePlaybackRouteStartedAt) &&
          Array.isArray(routePoints) && routePoints.length >= 2
        );
        if (hasMatchingPlaybackRoute && partyMarker) return;

        const playbackDistance = hasMatchingPlaybackRoute
          ? window.getPartyPlaybackDistance(window.partyPlaybackState, window.getSynchronizedRouteNow())
          : null;
        const playbackPosition = hasMatchingPlaybackRoute
          ? window.getPartyPlaybackDisplayPosition(playbackDistance)
          : null;
        const coordinates = playbackPosition
          ? [playbackPosition.lat, playbackPosition.lng]
          : [position.lat, position.lng];

        // Если маркера ещё нет — создаём его
        if (!partyMarker) {
          let partyPane = map.getPane("party-marker-pane");
          if (!partyPane) partyPane = map.createPane("party-marker-pane");
          // Отряд всегда выше маршрутных жетонов, включая флажок финиша.
          partyPane.style.zIndex = "760";
          partyMarker = L.marker(coordinates, {
  pane: "party-marker-pane",
  icon: partyIcon,
  interactive: true,
  zIndexOffset: 2000
}).addTo(map);
// Маркер создаётся внутри module-скрипта, но обработчик клика по карте
// объявлен в обычном script. Публикуем ссылку для безопасного доступа из него.
window.partyMarker = partyMarker;
if (window.partyMarkerHiddenForSettlementExit) {
  partyMarker._icon.style.transition = "none";
  partyMarker._icon.style.opacity = "0";
  partyMarker._icon.style.pointerEvents = "none";
}

partyMarker.on("click", function() {
  
  

  // Если маршрут уже прокладывается, повторный клик ничего не делает
  if (window.routeMode) return;

  const markerIsPausedInSettlement = Boolean(
    window.partyPlaybackState && window.partyPlaybackState.status === "paused"
  );
  const hiddenMarkerStartArea = partyMarker &&
    (window.partyMarkerHiddenForSettlementExit || markerIsPausedInSettlement)
      ? findSettlementAt(partyMarker.getLatLng()) : null;
  const pausedIntermediateStateId = window.partyPlaybackState &&
    window.partyPlaybackState.status === "paused" &&
    window.partyPlaybackState.intermediateSettlementReached &&
    window.partyPlaybackState.intermediateSettlementId != null
      ? String(window.partyPlaybackState.intermediateSettlementId) : null;
  const previousTerminalCityId = isTerminalSettlementPaused(window.partyPlaybackState)
    ? String(window.routeDestinationCityId)
    : (!pausedIntermediateStateId && hiddenMarkerStartArea && hiddenMarkerStartArea.id != null
        ? String(hiddenMarkerStartArea.id) : null);
  const previousIntermediateCityId = !previousTerminalCityId ? pausedIntermediateStateId : null;
  const previousIntermediateArea = previousIntermediateCityId
    ? (window.settlementAreas || []).find(item => String(item.id) === previousIntermediateCityId)
    : null;
  const previousTerminalArea = previousTerminalCityId
    ? (window.settlementAreas || []).find(item => String(item.id) === previousTerminalCityId)
    : null;
  const markerStartArea = !previousIntermediateArea && !previousTerminalArea &&
    partyMarker && (window.partyMarkerHiddenForSettlementExit || markerIsPausedInSettlement)
      ? findSettlementAt(partyMarker.getLatLng()) : null;
  const previousStartArea = previousIntermediateArea || previousTerminalArea || markerStartArea;
  window.routeStartSettlementId = previousStartArea && previousStartArea.id != null
    ? String(previousStartArea.id)
    : (previousTerminalCityId || previousIntermediateCityId || null);
  // Прямой двойной клик по городу должен отменяться так же безопасно,
  // как редактирование через шестерёнку: запоминаем занятый город как
  // источник редактора, чтобы отмена не показывала маркер и не стирала контур.
  window.routeEditorOriginIntermediateSnapshot = previousIntermediateCityId ? {
    cityId: previousIntermediateCityId
  } : null;
  // При запуске нового маршрута убираем обводки только тех городов,
  // которые в старом маршруте расположены ПОСЛЕ текущего города.
  // Уже пройденные поселения и обводку занятого города сохраняем.
  if (previousIntermediateCityId && Array.isArray(window.routeIntermediateCityIds)) {
    const oldCityIds = window.routeIntermediateCityIds.map(id => String(id));
    const currentIndex = oldCityIds.indexOf(previousIntermediateCityId);
    const futureCityIds = currentIndex >= 0 ? oldCityIds.slice(currentIndex + 1) : [];
    if (typeof window.cancelPendingRouteSettlementTraces === "function") {
      window.cancelPendingRouteSettlementTraces();
    }
    futureCityIds.forEach(id => {
      if (typeof window.clearRouteDestinationSettlementTrace === "function") {
        window.clearRouteDestinationSettlementTrace(id);
      }
    });
    // Конечный город старого маршрута не входит в список промежуточных.
    // При старте нового маршрута из текущего промежуточного города его
    // трассу тоже нужно убрать, иначе финальная обводка остаётся висеть.
    const previousDestinationCityId = window.routeDestinationCityId != null
      ? String(window.routeDestinationCityId) : null;
    if (previousDestinationCityId && previousDestinationCityId !== previousIntermediateCityId &&
        typeof window.clearRouteDestinationSettlementTrace === "function") {
      window.clearRouteDestinationSettlementTrace(previousDestinationCityId);
    }
  }
  window.routeEditorOriginTerminalSnapshot = previousTerminalCityId ? {
    cityId: previousTerminalCityId,
    routePoints: Array.isArray(routePoints) ? routePoints.map(point => {
      const copy = L.latLng(Number(point.lat), Number(point.lng));
      return copyRoutePointMetadata(point, copy);
    }) : [],
    playbackState: window.partyPlaybackState ? { ...window.partyPlaybackState } : null,
    routeStartedAt: window.routePlaybackRouteStartedAt || null,
    destinationBoundaryPoint: window.routeDestinationBoundaryPoint
      ? L.latLng(window.routeDestinationBoundaryPoint.lat, window.routeDestinationBoundaryPoint.lng) : null,
    destinationApproachPoint: window.routeDestinationApproachPoint
      ? L.latLng(window.routeDestinationApproachPoint.lat, window.routeDestinationApproachPoint.lng) : null,
    intermediateCityIds: Array.isArray(window.routeIntermediateCityIds)
      ? window.routeIntermediateCityIds.slice() : []
  } : null;
  if (previousTerminalCityId && typeof window.completeRouteSettlementOutline === "function") {
    const previousTerminalArea = (window.settlementAreas || []).find(item =>
      String(item.id) === previousTerminalCityId
    );
    if (previousTerminalArea) window.completeRouteSettlementOutline(previousTerminalArea);
  }

  // Перед началом новой геометрии переносим накопленное время пути
  // от последнего привала из предыдущего подтверждённого маршрута.
  // Иначе каждый новый короткий маршрут начинал бы отсчёт заново.
  const previousPlaybackState = window.partyPlaybackState;
  const previousRouteStartedAt = Number(window.routePlaybackRouteStartedAt);
  if (Array.isArray(routePoints) && routePoints.length > 1 &&
      previousPlaybackState && Number.isFinite(previousRouteStartedAt) &&
      previousRouteStartedAt > 0 &&
      Number(previousPlaybackState.routeStartedAt) === previousRouteStartedAt &&
      typeof window.getPartyPlaybackDistance === "function" &&
      typeof window.getSynchronizedRouteNow === "function") {
    const previousDistance = window.getPartyPlaybackDistance(
      previousPlaybackState, window.getSynchronizedRouteNow()
    );
    routeRestElapsedCarryUnits = getRouteElapsedUnitsSinceLastRest(
      routePoints, previousDistance, routeRestElapsedCarryUnits
    );
  }

if (!previousTerminalCityId && !previousIntermediateCityId && !markerStartArea) {
  setPartyMarkerVisible(true);
}
if (previousStartArea && previousStartArea.center &&
    (previousIntermediateArea || previousTerminalArea || markerStartArea)) {
  // Выход из любого занятого города начинается из его центра.
  // Маркер остаётся скрытым на всём протяжении нахождения в городе.
  partyMarker.setLatLng(previousStartArea.center);
  setPartyMarkerVisible(false);
}

window.routeMode = true;
window.routeAnimationPublished = false;
window.routeEditingConfirmedRoute = false;
if (routeLaunchPanel) routeLaunchPanel.style.display = "none";
pendingRouteResumeState = null;
pendingRoutePlaybackResumeDistance = null;
lastConfirmedRoutePointSnapshot = [];
routeFinished = false;
window.routeDestinationCityId = null;
window.routeDestinationBoundaryPoint = null;
window.routeDestinationApproachPoint = null;
window.routeIntermediateCityIds = window.routeStartSettlementId
  ? [String(window.routeStartSettlementId)] : [];

window.routeIntermediateSettlementUndoSnapshots = [];
clearRouteIntermediateCityOutlines();
// При выходе из промежуточного города сохраняем его обводку, несмотря на
// сброс старых промежуточных обводок предыдущего маршрута.
if (previousIntermediateArea && typeof window.completeRouteSettlementOutline === "function") {
  window.completeRouteSettlementOutline(previousIntermediateArea);
} else if (window.clearSettlementOutline) {
  // Обводку конечного города сбрасываем при обычном старте нового маршрута.
  window.clearSettlementOutline();
}
// Сбрасываем состояние форсированного марша
routeForcedMarch = false;
routeForcedMarchStartDistance = 0;
routeForcedMarchStartUnits = 0;
routeForcedMarchEpochStartDistance = 0;
routeForcedMarchPendingExit = false;
routeForcedSegments = [];
routeRestResetDistances = [];

const forcedButton = document.getElementById("route-forced-march");

if (forcedButton) {
  forcedButton.classList.remove("active");
  forcedButton.setAttribute("aria-pressed", "false");
}

// Отключаем двойной клик для приближения карты
map.doubleClickZoom.disable();

// Начинаем маршрут из центра занятого города. После перезагрузки жетон
// может сохранять небольшое смещение внутри скрытого перехода, поэтому
// координаты центра надёжнее текущей экранной позиции маркера.
routePoints = [previousStartArea && previousStartArea.center
  ? L.latLng(Number(previousStartArea.center.lat), Number(previousStartArea.center.lng))
  : partyMarker.getLatLng()];

  lastCursorPosition = null;

  // Показываем панель управления
  createRoutePanel();
  routePanel.style.display = "grid";

  // Отображаем начальные значения
  updateRouteLine();
  console.log("Режим прокладки маршрута включён");
});

window.handleSettlementCityDoubleClick = function(latlng) {
  const state = window.partyPlaybackState;
  
  if (!latlng || !partyMarker || window.routeMode) return false;

  // После завершения маршрута двойной клик по конечному городу не должен
  // запускать новый маршрут из того же города до подтверждения результата.
  if (routeFinished && window.routePendingConfirmation) return false;

  let targetArea = null;
  const intermediateCityId = state && state.status === "paused" &&
    state.intermediateSettlementReached && state.intermediateSettlementId != null
      ? String(state.intermediateSettlementId) : null;

  if (intermediateCityId) {
    targetArea = (window.settlementAreas || []).find(item =>
      String(item.id) === intermediateCityId
    ) || null;
  } else if (isTerminalSettlementPaused(state)) {
    const destination = getTerminalDestinationSettlement();
    targetArea = destination ? destination.area : null;
  }

  // После лагеря Firebase может сохранить паузу уже без флага
  // terminalSettlementReached/intermediateSettlementReached. Если жетон
  // по-прежнему скрыт внутри поселения, определяем занятый город по его
  // фактическому положению — двойной клик должен запускать новый маршрут.
  if (!targetArea && state && state.status === "paused" && partyMarker) {
    // В том числе поддерживаем город после форсированного марша и лагеря:
    // состояние прибытия могло потерять специальные флаги, но маркер остался
    // внутри города. Для команды двойного клика этого достаточно.
    const markerPosition = partyMarker.getLatLng();
    targetArea = (window.settlementAreas || []).find(area =>
      Array.isArray(area.points) && area.points.length >= 3 &&
      typeof window.pointInSettlement === "function" &&
      window.pointInSettlement(markerPosition, area.points)
    ) || null;
  }

  if (!targetArea) return false;
  const visualPolygon = getSettlementClickPolygon(targetArea, 4);
  if (!isPointInsideSettlementClickPolygon(latlng, visualPolygon)) return false;

  
  

  // Одиночный клик по городу остаётся обычным кликом карты.
  // Только двойной клик запускает стандартную логику нового маршрута.
  if (map.doubleClickZoom) map.doubleClickZoom.disable();
  partyMarker.fire("click");
  return true;
};

map.on("dblclick", function(e) {
  // Двойной клик имеет приоритет над одиночным: не даём отложенному
  // открытию городского меню перехватить управление.
  cancelPendingCityMenuOpen();

  if (window.settlementDrawingActive || settlementJustDrew) return;

  // Нативное событие Leaflet — страховка для двойного клика по цели
  // во время прокладки маршрута. Если собственный таймер уже успел
  // принять первый клик за одиночный, второй клик мог только создать
  // новое ожидание, а этот обработчик раньше вообще не завершал маршрут.
  // Повторный вызов с той же координатой переводит пару кликов в обычную
  // ветку завершения handlePartyRouteClick, не меняя её геометрию.
  if (window.routeMode && typeof window.handlePartyRouteClick === "function") {
    window.handlePartyRouteClick(e.latlng);
    if (window.routeMode) window.handlePartyRouteClick(e.latlng);
    if (e.originalEvent) {
      e.originalEvent.preventDefault();
      e.originalEvent.stopPropagation();
    }
    return;
  }

  if (window.handleSettlementCityDoubleClick(e.latlng)) {
    if (e.originalEvent) {
      e.originalEvent.preventDefault();
      e.originalEvent.stopPropagation();
    }
  }
});
// =====================================
// ПОСТРОЕНИЕ МАРШРУТА
// =====================================

let routePoints = [];
// Доступ к тому же массиву маршрута из обработчиков вне этой области.
Object.defineProperty(window, "routePoints", {
  configurable: true,
  get: function() { return routePoints; },
  set: function(value) { routePoints = Array.isArray(value) ? value : []; }
});
let routeLine = null;
window.routeRestMarkers = [];
let routeEndMarker = null;

// Невидимые области поселений и состояние маршрута обрабатываются ниже.

// Состояние завершения маршрута
let routeFinished = false;

// Обработка одиночного и двойного клика
let pendingRouteClickTimer = null;
let pendingRouteClickPosition = null;
let pendingRouteClickPace = null;
let pendingRouteClickSpeedReduced = null;

let routePace = "normal";
let routeSpeedReduced = false;
let routeForcedMarch = false;

// Завершённые участки форсированного марша хранят неизменяемые границы
// в координатах маршрута.
let routeForcedSegments = [];
// Доля игрового дня, уже пройденная от последнего привала до текущего начала маршрута.
let routeRestElapsedCarryUnits = 0;
// Точки добровольного лагеря сбрасывают дневной отсчёт, но не создают жетон привала.
let routeRestResetDistances = [];

// Начало активного форсированного марша — абсолютная точка маршрута;
// параметры уже пройденных участков не пересчитываются при смене темпа.
let routeForcedMarchStartDistance = 0;
let routeForcedMarchStartUnits = 0;
let routeForcedMarchEpochStartDistance = 0;
let routeForcedMarchPendingExit = false;

// Мост к состоянию форсированного марша для обработчиков поселений,
// которые находятся в отдельной области видимости ES-модуля.
Object.defineProperties(window, {
  routeForcedMarch: {
    configurable: true,
    get: function() { return routeForcedMarch; },
    set: function(value) { routeForcedMarch = !!value; }
  },
  routeForcedMarchPendingExit: {
    configurable: true,
    get: function() { return routeForcedMarchPendingExit; },
    set: function(value) { routeForcedMarchPendingExit = !!value; }
  },
  routeForcedMarchEpochStartDistance: {
    configurable: true,
    get: function() { return routeForcedMarchEpochStartDistance; },
    set: function(value) { routeForcedMarchEpochStartDistance = Number(value) || 0; }
  },
  routeForcedMarchStartDistance: {
    configurable: true,
    get: function() { return routeForcedMarchStartDistance; },
    set: function(value) { routeForcedMarchStartDistance = Number(value) || 0; }
  },
  routeForcedMarchStartUnits: {
    configurable: true,
    get: function() { return routeForcedMarchStartUnits; },
    set: function(value) { routeForcedMarchStartUnits = Number(value) || 0; }
  },
  // Массив завершённых участков форсированного марша также читается
  // обработчиком промежуточных поселений из внешней области видимости.
  routeForcedSegments: {
    configurable: true,
    get: function() { return routeForcedSegments; },
    set: function(value) { routeForcedSegments = Array.isArray(value) ? value : []; }
  },
  routeRestElapsedCarryUnits: {
    configurable: true,
    get: function() { return routeRestElapsedCarryUnits; },
    set: function(value) { routeRestElapsedCarryUnits = Math.max(0, Number(value) || 0); }
  }
});

const routePaceLimits = {
  slow: 225,
  normal: 300,
  fast: 375
};

// Настройки передвижения хранятся на конечной точке каждого сегмента.
// Поэтому изменение панели влияет только на новый/текущий предпросмотр,
// но не пересчитывает уже зафиксированные нажатием ЛКМ участки.
function getRouteSegmentPace(point) {
  return point && routePaceLimits[point._routePace]
    ? point._routePace : routePace;
}

function getRouteSegmentSpeedReduced(point) {
  return point && point._routeSpeedReduced !== undefined
    ? Boolean(point._routeSpeedReduced) : routeSpeedReduced;
}

function getRouteSegmentDailyLimit(point) {
  const pace = getRouteSegmentPace(point);
  return routePaceLimits[pace] * (getRouteSegmentSpeedReduced(point) ? 0.5 : 1);
}

function applyRouteTravelSettings(point, pace = routePace, speedReduced = routeSpeedReduced) {
  if (!point) return point;
  point._routePace = routePaceLimits[pace] ? pace : routePace;
  point._routeSpeedReduced = Boolean(speedReduced);
  return point;
}

// Обработчики поселений находятся в отдельном ES-модуле, поэтому функция
// фиксации настроек сегмента должна быть доступна через window.
window.applyRouteTravelSettings = applyRouteTravelSettings;

function updateRouteTravelSettingsControls() {
  const disabled = routeFinished || Boolean(window.routePendingConfirmation) || !window.routeMode;
  if (!routePanel) return;
  routePanel.querySelectorAll('.route-speed').forEach(button => {
    button.disabled = disabled;
  });
  const reducedButton = routePanel.querySelector('#route-reduced-speed');
  if (reducedButton) reducedButton.disabled = disabled;
}

function getRoutePointTravelSettingsSnapshot(point, index) {
  return {
    segmentPace: index > 0 ? getRouteSegmentPace(point) : null,
    segmentSpeedReduced: index > 0 ? getRouteSegmentSpeedReduced(point) : null
  };
}
// Публичный мост к состоянию темпа для обработчиков выбора поселений,
// расположенных вне initializeParty().
Object.defineProperties(window, {
  routePaceLimits: { configurable: true, value: routePaceLimits },
  routePace: {
    configurable: true,
    get: () => routePace,
    set: value => { routePace = value; }
  },
  routeSpeedReduced: {
    configurable: true,
    get: () => routeSpeedReduced,
    set: value => { routeSpeedReduced = !!value; }
  }
});
const KM_PER_PIXEL = 38.6 / 300;
let routePanel = null;
let routeLaunchPanel = null;
let partyActionConfirmationOverlay = null;
let partyActionConfirmationId = null;
let partyActionConfirmationType = null;
let partyActionConfirmationSafety = "unsafe";
let partyActionConfirmationMovementSnapshot = null;
let partyActionConfirmationSubmitting = false;
let partyActionConfirmationExpiryTimer = null;

function ensurePartyActionConfirmationDialog() {
  if (partyActionConfirmationOverlay) return partyActionConfirmationOverlay;

  const style = document.createElement("style");
  style.textContent = `
    #party-action-confirmation-overlay {
      position: fixed;
      inset: 0;
      z-index: 12000;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
      background: rgba(0, 0, 0, 0.72);
      backdrop-filter: blur(2px);
      -webkit-backdrop-filter: blur(2px);
    }
    #party-action-confirmation-dialog {
      width: min(330px, calc(100vw - 40px));
      box-sizing: border-box;
      padding: 19px 20px 17px;
      color: #eee2c8;
      background: #211b16;
      border: 2px solid #d6b46a;
      border-radius: 9px;
      box-shadow: 0 8px 28px #000d, inset 0 1px 0 #ffffff12;
      font-family: Georgia, serif;
      text-align: center;
    }
    #party-action-confirmation-text {
      margin: 0 0 18px;
      font-size: 17px;
      line-height: 1.4;
    }
    #party-action-confirmation-hours {
      display: none;
      width: 112px;
      box-sizing: border-box;
      margin: -5px auto 16px;
      padding: 8px 10px;
      color: #eee2c8;
      background: #17130f;
      border: 1px solid #92764e;
      border-radius: 6px;
      font: 17px Georgia, serif;
      text-align: center;
    }
    #party-action-confirmation-hours:focus {
      outline: 2px solid #d6b46a;
      outline-offset: 2px;
    }
    #party-action-until-camp {
      display:block;width:100%;margin:0 0 12px;padding:8px;
      color:#e4cfaa;background:#393027;border:1px solid #92764e;border-radius:6px;
      font:14px Georgia,serif;cursor:pointer;
    }
    #party-action-until-camp:disabled{opacity:.5;cursor:default}
    #party-action-until-camp[hidden]{display:none}
    #party-camp-clock-status{margin:0 0 12px;padding:8px;border:1px solid #6c5739;border-radius:6px;color:#ddc8a4;background:#191510;text-align:left;font:12px/1.5 system-ui,sans-serif;white-space:pre-line;overflow-wrap:anywhere}
    #party-camp-clock-status[hidden]{display:none}
    #party-action-confirmation-buttons {
      display: flex;
      justify-content: center;
      gap: 10px;
    }
    #party-action-confirmation-buttons button {
      min-width: 92px;
      padding: 9px 16px;
      color: #eee2c8;
      background: #393027;
      border: 1px solid #92764e;
      border-radius: 6px;
      font: 15px Georgia, serif;
      cursor: pointer;
    }
    #party-action-confirmation-buttons button[data-answer="yes"] {
      background: #385b37;
      border-color: #78936a;
    }
    #party-action-confirmation-buttons button:disabled {
      opacity: .5;
      cursor: wait;
    }
  `;
  document.head.appendChild(style);

  const overlay = document.createElement("div");
  overlay.id = "party-action-confirmation-overlay";
  overlay.innerHTML = `
    <div id="party-action-confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="party-action-confirmation-text">
      <div id="party-action-confirmation-text"></div>
      <input id="party-action-confirmation-hours" type="number" min="0.1" max="720" step="0.1" inputmode="decimal" placeholder="Часы" aria-label="Количество часов">
      <p id="party-camp-clock-status" role="status" hidden></p>
      <button id="party-action-until-camp" type="button" hidden>Провести время до ночлега</button>
      <div id="party-action-confirmation-buttons">
        <button type="button" data-answer="yes">Да</button>
        <button type="button" data-answer="no">Нет</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  partyActionConfirmationOverlay = overlay;

  overlay.querySelector("#party-action-until-camp").addEventListener("click",async function(){
    if(partyActionConfirmationType!=="time"||partyActionConfirmationSubmitting)return;
    const state=window.partyPlaybackState,wait=window.getPartyCampWait?.(state);
    if(!Number.isFinite(wait)||wait<=0||state?.campEncounter||state?.travelEvent)return;
    partyActionConfirmationSubmitting=true;
    overlay.querySelectorAll("button").forEach(button=>button.disabled=true);
    try{await performPartyElapsedTime(wait,true);closePartyActionConfirmation();}
    catch(error){console.error(error);partyActionConfirmationSubmitting=false;overlay.querySelectorAll("button").forEach(button=>button.disabled=false);alert(error.message||"Не удалось перевести игровое время");syncRouteLaunchControls();}
  });
  overlay.querySelectorAll("button[data-answer]").forEach(button => {
    button.addEventListener("click", async function() {
      if (partyActionConfirmationSubmitting || !partyActionConfirmationId) return;
      const requestId = partyActionConfirmationId;
      const actionType = partyActionConfirmationType;
      const answer = button.dataset.answer;
      // Firebase может прислать resolved-снимок до завершения await ниже.
      // applyPartyActionConfirmation() тогда вызовет closePartyActionConfirmation()
      // и очистит общие переменные. Сохраняем данные подтверждения локально,
      // чтобы отдых не потерял movementSnapshot из-за этой гонки.
      const actionSafety = partyActionConfirmationSafety;
      const actionMovementSnapshot = partyActionConfirmationMovementSnapshot
        ? JSON.parse(JSON.stringify(partyActionConfirmationMovementSnapshot)) : null;
      partyActionConfirmationSubmitting = true;
      overlay.querySelectorAll("button").forEach(item => { item.disabled = true; });
      try {
        if (actionType === "time") {
          const hoursInput = overlay.querySelector("#party-action-confirmation-hours");
          const hours = Number(String(hoursInput && hoursInput.value || "").replace(",", "."));
          if (answer === "yes") {
            if (!Number.isFinite(hours) || hours < 0.1 || hours > 720) {
              partyActionConfirmationSubmitting = false;
              overlay.querySelectorAll("button").forEach(item => { item.disabled = false; });
              if (hoursInput) { hoursInput.focus(); hoursInput.setCustomValidity("Введите число от 0,1 до 720 часов"); hoursInput.reportValidity(); }
              return;
            }
            if (hoursInput) hoursInput.setCustomValidity("");
            await performPartyElapsedTime(hours);
          }
          closePartyActionConfirmation();
          return;
        }
        if (typeof window.resolvePartyActionConfirmation !== "function") {
          throw new Error("Синхронизация подтверждения ещё не готова");
        }
        const accepted = await window.resolvePartyActionConfirmation(requestId, answer);
        if (accepted && answer === "yes") {
          await performPartyRest(actionType, actionSafety, actionMovementSnapshot, requestId);
        }
      } catch (error) {
        console.error("Не удалось обработать подтверждение отдыха:", error);
        partyActionConfirmationSubmitting = false;
        overlay.querySelectorAll("button").forEach(item => { item.disabled = false; });
        alert(error.message||"Не удалось сохранить действие");
        syncRouteLaunchControls();
      }
    });
  });

  return overlay;
}

function closePartyActionConfirmation() {
  if (partyActionConfirmationExpiryTimer) {
    clearTimeout(partyActionConfirmationExpiryTimer);
    partyActionConfirmationExpiryTimer = null;
  }
  if (partyActionConfirmationOverlay) partyActionConfirmationOverlay.style.display = "none";
  partyActionConfirmationId = null;
  partyActionConfirmationType = null;
  partyActionConfirmationMovementSnapshot = null;
  partyActionConfirmationSubmitting = false;
  if (partyActionConfirmationOverlay) {
    partyActionConfirmationOverlay.querySelectorAll("button").forEach(button => { button.disabled = false; });
  }
  syncRouteLaunchControls();
}

window.applyPartyActionConfirmation = function(confirmation) {
  if (!confirmation || confirmation.status !== "pending") {
    if (partyActionConfirmationType === "time" && !confirmation) return;
    if (!confirmation || (partyActionConfirmationId && confirmation.id === partyActionConfirmationId)) {
      closePartyActionConfirmation();
    }
    return;
  }

  const createdAt = Number(confirmation.createdAt) || 0;
  const remaining = 120000 - (window.getSynchronizedRouteNow() - createdAt);
  if (!confirmation.id || !["camp", "fire"].includes(confirmation.action) || remaining <= 0) {
    closePartyActionConfirmation();
    return;
  }

  const overlay = ensurePartyActionConfirmationDialog();
  partyActionConfirmationId = String(confirmation.id);
  partyActionConfirmationType = confirmation.action;
  partyActionConfirmationSafety = confirmation.campSafety === "safe" ? "safe" : "unsafe";
  partyActionConfirmationMovementSnapshot = confirmation.movementSnapshot &&
    typeof confirmation.movementSnapshot === "object" ? confirmation.movementSnapshot : null;
  const message = overlay.querySelector("#party-action-confirmation-text");
  const hoursInput = overlay.querySelector("#party-action-confirmation-hours");
  if (hoursInput) hoursInput.style.display = "none";
  overlay.querySelector("#party-action-until-camp").hidden=true;
  overlay.querySelector("#party-camp-clock-status").hidden=true;
  message.textContent = confirmation.action === "camp"
    ? "Разбить лагерь здесь?"
    : "Остановиться отдохнуть здесь?";
  overlay.style.display = "flex";
  overlay.querySelectorAll("button").forEach(button => { button.disabled = false; });
  if (partyActionConfirmationExpiryTimer) clearTimeout(partyActionConfirmationExpiryTimer);
  partyActionConfirmationExpiryTimer = setTimeout(function() {
    if (partyActionConfirmationId === String(confirmation.id)) closePartyActionConfirmation();
  }, remaining);
  syncRouteLaunchControls();
};

async function requestPartyActionConfirmation(action) {
  if (partyActionConfirmationSubmitting || partyActionConfirmationId) return;
  if(window.partyPlaybackState?.campEncounter||window.partyPlaybackState?.travelEvent)return;
  if(action==="camp"&&!window.canStartPartyCamp())return;
  if (typeof window.publishPartyActionConfirmation !== "function") {
    console.error("Синхронизация подтверждения отдыха ещё не готова");
    return;
  }
  const safetySlider = routeLaunchPanel && routeLaunchPanel.querySelector("#route-party-camp-safety-slider");
  const campSafety = safetySlider && safetySlider.value === "1" ? "safe" : "unsafe";
  const state = window.partyPlaybackState || {};
  const movementSnapshot = state.status === "paused" ? {
    startDistance: Math.max(0, Number(state.startDistance) || 0),
    worldTimeHours: window.getPartyGameTimeHours(state),
    travelElapsedHours: window.getPartyTravelElapsedHours(state),
    campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
    restResetDistances: routeRestResetDistances.slice(),
    restElapsedCarryUnits: Math.max(0, Number(routeRestElapsedCarryUnits) || 0),
    forcedSegments: routeForcedSegments.map(segment => ({ ...segment })),
    forcedMarchStartDistance: Math.max(0, Number(routeForcedMarchStartDistance) || 0),
    forcedMarchStartUnits: Math.max(0, Number(routeForcedMarchStartUnits) || 0),
    forcedMarchEpochStartDistance: Math.max(0, Number(routeForcedMarchEpochStartDistance) || 0)
  } : null;
  try {
    await window.publishPartyActionConfirmation(action, campSafety, movementSnapshot);
  } catch (error) {
    console.error("Не удалось запросить подтверждение отдыха:", error);
    alert(error.message||"Не удалось запросить отдых");
    syncRouteLaunchControls();
  }
}

function requestPartyElapsedTime() {
  if (partyActionConfirmationSubmitting || partyActionConfirmationId) return;
  const state = window.partyPlaybackState;
  if (!state || state.status !== "paused" || state.campEncounter || state.travelEvent || routeMarkerAnimations.length > 0) return;
  const overlay = ensurePartyActionConfirmationDialog();
  partyActionConfirmationId = "elapsed-time-" + String(Date.now());
  partyActionConfirmationType = "time";
  const message = overlay.querySelector("#party-action-confirmation-text");
  const hoursInput = overlay.querySelector("#party-action-confirmation-hours");
  const wait=window.getPartyCampWait(state);
  message.textContent = "Сколько часов прошло?";
  overlay.querySelector("#party-camp-clock-status").hidden=false;
  const until=overlay.querySelector("#party-action-until-camp");
  until.hidden=false;
  until.disabled=!Number.isFinite(wait)||wait<=0;
  until.title=Number.isFinite(wait)&&wait>0?"До ночлега: "+campWaitLabel(wait):Number.isFinite(wait)?"Продолжительный отдых доступен":"Ожидается синхронизация отдыха";
  if (hoursInput) {
    hoursInput.style.display = "block";
    hoursInput.value = "1";
    hoursInput.setCustomValidity("");
  }
  overlay.style.display = "flex";
  overlay.querySelectorAll("button").forEach(button => { button.disabled = false; });
  until.disabled=!Number.isFinite(wait)||wait<=0;
  syncRouteLaunchControls();
  window.refreshLongRestClock?.().catch(()=>{}).finally(()=>syncRouteLaunchControls());
  if (hoursInput) {
    setTimeout(() => { if (partyActionConfirmationType === "time") { hoursInput.focus(); hoursInput.select(); } }, 0);
  }
}

async function performPartyElapsedTime(hours,untilCamp=false) {
  const state = window.partyPlaybackState;
  if (!state || state.status !== "paused" || state.campEncounter || state.travelEvent || !Number.isFinite(hours) || hours <= 0 || (!untilCamp&&hours > 720)) throw Error("Игровое время сейчас изменить нельзя");
  if(typeof window.publishPartyElapsedTime!=="function")throw Error("Синхронизация времени ещё не готова");
  const expected={routeStartedAt:state.routeStartedAt||window.routePlaybackRouteStartedAt||null,
    startDistance:Math.max(0,Number(state.startDistance)||0),worldTimeHours:window.getPartyGameTimeHours(state)};
  const committed=await window.publishPartyElapsedTime(expected,hours,untilCamp);
  // A newer Firebase snapshot must not be overwritten by this response.
  const current=window.partyPlaybackState;
  if(current&&Number(current.routeStartedAt)===Number(committed.routeStartedAt)&&
      (Number(current.updatedAt)||0)<=(Number(committed.updatedAt)||0)){
    window.applyPartyPlaybackState(committed);
  }
  // A manual time skip must also refresh the independent rest clock.
  // Never unlock on a read error or assume it means there was no previous rest.
  try{await window.refreshLongRestClock?.();}catch(error){
    console.warn("Игровое время сохранено, но часы отдыха недоступны",error);
    if(window.dndLongRestClockError==="permission")alert("Игровое время сохранено, но палатка заблокирована: Firebase запрещает чтение longRestClock. Опубликуй правила V64.15.1.");
  }
  syncRouteLaunchControls();
}

window.getPartyCampWait=function(state=window.partyPlaybackState){
  if(!window.dndLongRestClockReady||!window.getPartyGameTimeHours)return Infinity;
  return remainingCampHours(window.dndLongRestClock,window.getPartyGameTimeHours(state));
};
window.canStartPartyCamp=function(state=window.partyPlaybackState){
  return campAllowed({ready:window.dndLongRestClockReady,clock:window.dndLongRestClock,
    now:window.getPartyGameTimeHours?.(state),pending:!!(state?.campEncounter||state?.travelEvent)});
};
let campCompletionBusy=false;
window.finishCampEncounter=async function(){
  if(campCompletionBusy||!window.dndFirebase?.isGameMaster)throw Error("Завершение уже выполняется или нет доступа");
  campCompletionBusy=true;
  try{
    const state=await window.readCampMovement(),event=state?.campEncounter;
    if(!event)return;
    window.applyPartyPlaybackState(state);
    if(!event.restRequestId){
      const next=await window.closeLegacyCampMovement(event);
      window.applyPartyPlaybackState(next);return;
    }
    const eligibleUids=await window.prepareCampRecovery(event);
    await performPartyRest("camp",event.safety,null,event.restRequestId,{eligibleUids});
  }finally{campCompletionBusy=false;}
};
async function performPartyRest(action, campSafety = "unsafe", movementSnapshot = null, requestId = null, completion = null) {
  let state = window.partyPlaybackState;
  if (!state || (state.status !== "paused" && !movementSnapshot) || !["camp", "fire"].includes(action)) return;
  if(completion){
    if(action!=="camp"||!window.dndFirebase?.isGameMaster||state.campEncounter?.restRequestId!==requestId)throw Error("Событие отдыха изменилось");
    if(!window.dndLongRestClockReady||remainingCampHours(window.dndLongRestClock,state.campEncounter.startHour)>0)throw Error("До начала отдыха не прошло 16 часов");
    if(window.getPartyGameTimeHours(state)!==state.campEncounter.startHour)throw Error("Игровое время изменилось во время события");
  }else if(state.campEncounter||state.travelEvent||(action==="camp"&&!window.canStartPartyCamp(state)))return;
  // Запрос палатки несёт снимок позиции и дневных границ именно того
  // момента, когда игрок нажал кнопку. Это исключает гонку между записью
  // паузы и отдельной записью запроса отдыха в Firebase.
  if (movementSnapshot && Number.isFinite(Number(movementSnapshot.startDistance))) {
    state = {
      ...state,
      status: "paused",
      startedAt: null,
      startDistance: Math.max(0, Number(movementSnapshot.startDistance) || 0),
      worldTimeHours: Number.isFinite(Number(movementSnapshot.worldTimeHours)) ? Number(movementSnapshot.worldTimeHours) : Number(state.worldTimeHours) || 0,
      travelElapsedHours: Number(movementSnapshot.travelElapsedHours) || 0,
      campHoursElapsed: Math.max(0, Number(movementSnapshot.campHoursElapsed) || 0)
    };
    if (Array.isArray(movementSnapshot.restResetDistances)) {
      routeRestResetDistances = movementSnapshot.restResetDistances
        .map(Number).filter(distance => Number.isFinite(distance) && distance > 0.001).sort((a,b) => a-b);
    }
    if (Number.isFinite(Number(movementSnapshot.restElapsedCarryUnits))) {
      routeRestElapsedCarryUnits = Math.max(0, Math.min(0.999999, Number(movementSnapshot.restElapsedCarryUnits) || 0));
    }
    if (Array.isArray(movementSnapshot.forcedSegments)) {
      routeForcedSegments = movementSnapshot.forcedSegments.map(segment => ({ ...segment }));
    }
    if (Number.isFinite(Number(movementSnapshot.forcedMarchStartDistance))) routeForcedMarchStartDistance = Math.max(0, Number(movementSnapshot.forcedMarchStartDistance) || 0);
    if (Number.isFinite(Number(movementSnapshot.forcedMarchStartUnits))) routeForcedMarchStartUnits = Math.max(0, Number(movementSnapshot.forcedMarchStartUnits) || 0);
    if (Number.isFinite(Number(movementSnapshot.forcedMarchEpochStartDistance))) routeForcedMarchEpochStartDistance = Math.max(0, Number(movementSnapshot.forcedMarchEpochStartDistance) || 0);
    window.partyPlaybackState = state;
  }
  const hours = action === "camp" ? 8 : 1;
  const currentDistance = Math.max(0, Number(state.startDistance) || 0);
  let campEncounter = null;
  if (action === "camp" && !completion) {
    if(!requestId||!window.canStartPartyCamp(state))return;
    const safePlace = campSafety === "safe";
    const chancePercent = safePlace ? 5 : 25;
    const roll = Math.floor(Math.random() * 100) + 1;
    const attacked = roll <= chancePercent;
    const pool = Array.isArray(window.dndCampAttackScenarios) ? window.dndCampAttackScenarios : [];
    // Все сценарии равновероятны: пул содержит по 44 варианта каждой сложности.
    const scenario = attacked && pool.length
      ? pool[Math.floor(Math.random() * pool.length)] : null;
    campEncounter = {
      id: String(window.getRouteSynchronizedNow ? window.getRouteSynchronizedNow() : Date.now()) + "_" +
        String(window.dndFirebase && window.dndFirebase.uid || "local"),
      safety: safePlace ? "safe" : "unsafe",
      chancePercent,
      roll,
      attacked: Boolean(attacked && scenario),
      scenario: scenario || null,
      createdAt: window.getRouteSynchronizedNow ? window.getRouteSynchronizedNow() : Date.now(),
      restRequestId:String(requestId),startHour:window.getPartyGameTimeHours(state)
    };
    const pending={...state,status:"paused",startedAt:null,campEncounter};
    const committed=await window.publishPartyPlaybackState(pending,null,true);
    if(window.partyPlaybackState?.campEncounter?.restRequestId!==campEncounter.restRequestId){
      window.applyPartyPlaybackState(committed);
      window.showCampEncounterResult?.(campEncounter);
    }
    return;
  }
  const campHoursElapsed = Math.max(0, Number(state.campHoursElapsed) || 0) + hours;
  const worldTimeHours = completion?campCompletionHour(state.campEncounter.startHour):window.getPartyGameTimeHours(state) + hours;
  // Фиксируем дневной прогресс ДО добавления новой точки лагеря:
  // он нужен, чтобы сдвинуть будущие границы форсированного марша
  // на расстояние, пройденное от предыдущего привала.
  const elapsedUnitsBeforeCamp = action === "camp"
    ? getRouteElapsedUnitsSinceLastRest(routePoints, currentDistance, routeRestElapsedCarryUnits)
    : 0;

  // Сохраняем состояние на случай, если запись отдыха в Firebase не удастся.
  const previousRestResetDistances = routeRestResetDistances.slice();
  const previousRestElapsedCarryUnits = routeRestElapsedCarryUnits;
  const previousForcedSegments = routeForcedSegments.map(segment => ({ ...segment }));
  const previousForcedMarch = routeForcedMarch;
  const previousForcedMarchPendingExit = routeForcedMarchPendingExit;
  const previousForcedMarchStartDistance = routeForcedMarchStartDistance;
  const previousForcedMarchStartUnits = routeForcedMarchStartUnits;
  const previousForcedMarchEpochStartDistance = routeForcedMarchEpochStartDistance;

  if (action === "camp") {
    // Полноценный лагерь начинает новый игровой день в точке отряда.
    // Нулевая дистанция тоже является полноценной точкой сброса: это важно
    // после входа в редактор, где уже пройденная геометрия обрезана до маркера.
    routeRestResetDistances = routeRestResetDistances
      .filter(distance => Math.abs(distance - currentDistance) > 0.02);
    if (currentDistance > 0.001) {
      routeRestResetDistances.push(currentDistance);
      routeRestResetDistances.sort((a, b) => a - b);
    }
    // В любой точке маршрута новый лагерь обнуляет накопленный carry-in.
    routeRestElapsedCarryUnits = 0;

    const routeLength = getRouteTravelLength(routePoints);

    // Если лагерь разбит внутри уже завершённого форсированного марша,
    // переносим его остаток целиком вперёд. Сохраняем общую длительность
    // участка (включая накопленное до его начала время), но начинаем её
    // заново от текущего маркера. Благодаря этому сдвигается и конечный
    // жетон обязательного привала, а не только разделитель/крестики.
    let futureForcedSegmentShifted = false;
    routeForcedSegments = routeForcedSegments.map(segment => {
      const distances = getForcedSegmentDistances(segment);
      const containsCampPoint = currentDistance >= distances.start - 0.02 &&
        currentDistance < distances.end - 0.001;
      if (!containsCampPoint) {
        // Если лагерь разбит до начала следующего форсированного участка,
        // его прежняя стартовая точка больше не является дневной границей.
        // Когда до неё от лагеря ещё не набирается полный день, переносим
        // весь форсированный участок к новой дневной границе и сохраняем
        // его исходную продолжительность в игровых днях.
        if (distances.start >= currentDistance - 0.02) {
          const timeToOldForcedStart = getRouteTravelTimeUnitsBetweenDistances(
            routePoints, currentDistance, distances.start
          );
          if (!futureForcedSegmentShifted) {
            futureForcedSegmentShifted = true;
            // После лагеря начало следующего форсированного марша должно
            // совпасть с ближайшей целой дневной границей от новой точки
            // отсчёта. Это работает и когда до старого начала меньше дня,
            // и когда прошло один или несколько полных дней с остатком.
            const nextDailyBoundaryUnits = Math.ceil(timeToOldForcedStart - 0.000001);
            const originalForcedDuration = getRouteTravelTimeUnitsBetweenDistances(
              routePoints, distances.start, distances.end
            );
            // Сдвигаем начало форсированного участка на весь прогресс,
            // который отряд набрал от предыдущего привала до лагеря.
            // Сумма оставшегося пути до старой границы и уже пройденного
            // времени даёт новую позицию той же границы относительно лагеря.
            const shiftedStartUnits = timeToOldForcedStart + elapsedUnitsBeforeCamp;
            const shiftedStart = elapsedUnitsBeforeCamp > 0.000001
              ? getRouteDistanceAtElapsedTime(
                  routePoints, currentDistance, shiftedStartUnits, routeLength
                )
              : distances.start;
            const shiftedEnd = shiftedStart > distances.start + 0.001
              ? getRouteDistanceAtElapsedTime(
                  routePoints, shiftedStart, originalForcedDuration, routeLength
                )
              : distances.end;
            return {
              start: shiftedStart,
              end: Math.max(shiftedStart, shiftedEnd),
              startUnits: 0,
              fixed: true
            };
          }
          return {
            start: distances.start,
            end: distances.end,
            startUnits: 0,
            fixed: true
          };
        }
        return { ...segment };
      }

      const previousReset = routeRestResetDistances
        .filter(distance => distance < currentDistance - 0.02 &&
          distance > distances.start + 0.001)
        .sort((a, b) => b - a)[0];
      const elapsedAnchor = Number.isFinite(previousReset) ? previousReset : distances.start;
      const carryAtAnchor = Number.isFinite(previousReset) ? 0 : distances.startUnits;
      const remainingSegmentUnits = getRouteTravelTimeUnitsBetweenDistances(
        routePoints, elapsedAnchor, distances.end
      );
      const preservedSegmentUnits = carryAtAnchor + remainingSegmentUnits;
      const shiftedEnd = getRouteDistanceAtElapsedTime(
        routePoints, currentDistance, preservedSegmentUnits, routeLength
      );
      return {
        start: currentDistance,
        end: Math.max(currentDistance, shiftedEnd),
        startUnits: 0,
        fixed: true
      };
    });

    // Активный (ещё не завершённый) форсированный марш тоже начинает
    // отсчёт заново от лагеря, не создавая отдельного жетона в этой точке.
    if (routeForcedMarch) {
      if (currentDistance >= routeForcedMarchStartDistance - 0.02) {
        // Лагерь разбит уже внутри активного форсированного марша:
        // его начало переносится прямо в точку отряда.
        routeForcedMarchStartDistance = currentDistance;
        routeForcedMarchEpochStartDistance = currentDistance;
      } else {
        // Лагерь разбит ДО начала активного форсированного марша,
        // который заканчивается конечным флажком, а не жетоном привала.
        // Сдвигаем начало так же, как начало завершённого участка:
        // учитываем и оставшееся время до старой границы, и уже пройденное
        // от предыдущего привала время до лагеря. Конечный флажок остаётся
        // на месте, поэтому меняется только длина оставшегося форсированного
        // отрезка.
        const timeToOldForcedStart = getRouteTravelTimeUnitsBetweenDistances(
          routePoints, currentDistance, routeForcedMarchStartDistance
        );
        const shiftedStartUnits = timeToOldForcedStart + elapsedUnitsBeforeCamp;
        const shiftedStart = elapsedUnitsBeforeCamp > 0.000001
          ? getRouteDistanceAtElapsedTime(
              routePoints, currentDistance, shiftedStartUnits, routeLength
            )
          : routeForcedMarchStartDistance;
        routeForcedMarchStartDistance = Math.max(
          currentDistance, Math.min(routeLength, shiftedStart)
        );
        routeForcedMarchEpochStartDistance = routeForcedMarchStartDistance;
      }

      // Новый лагерь обнуляет дневной carry и для активного участка.
      routeForcedMarchStartUnits = 0;

      // Если новая граница начала оказалась у самого флажка, активного
      // форсированного отрезка больше нет — выключаем его без лишней метки.
      if (routeForcedMarchStartDistance >= routeLength - 0.001) {
        routeForcedMarch = false;
        routeForcedMarchPendingExit = false;
        routeForcedMarchStartDistance = 0;
        routeForcedMarchStartUnits = 0;
        routeForcedMarchEpochStartDistance = 0;
        const forcedButton = document.getElementById("route-forced-march");
        if (forcedButton) {
          forcedButton.classList.remove("active");
          forcedButton.setAttribute("aria-pressed", "false");
        }
      }
    }
  }

  // Короткий отдых у костра только добавляет час. Обязательный привал
  // снимается исключительно полноценным разбитием лагеря.
  const campRequired = action === "camp" ? false : Boolean(state.campRequired);
  const restedState = {
    ...state,
    status: "paused",
    startDistance: currentDistance,
    startedAt: null,
    campRequired,
    campHoursElapsed,
    worldTimeHours,
    restResetDistances: routeRestResetDistances.slice(),
    ...(action === "camp" ? { campEncounter } : {})
  };
  window.partyPlaybackState = restedState;
  window.updateCelestialClock(restedState);
  renderPartyPlaybackState(restedState);
  if (action === "camp" && typeof window.updateRouteLine === "function") {
    window.updateRouteLine(null);
    updatePartyPlaybackRouteTokens(currentDistance);
  }
  try {
    await window.publishPartyPlaybackState({
      status: "paused",
      startDistance: currentDistance,
      startedAt: null,
      routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
      campRequired,
      campHoursElapsed,
      worldTimeHours,
      restResetDistances: routeRestResetDistances.slice(),
      ...(action === "camp" ? {
        campEncounter,
        restElapsedCarryUnits: Math.max(0, Number(routeRestElapsedCarryUnits) || 0),
        forcedSegments: routeForcedSegments.map(segment => ({ ...segment })),
        forcedMarchStartDistance: Math.max(0, Number(routeForcedMarchStartDistance) || 0),
        forcedMarchStartUnits: Math.max(0, Number(routeForcedMarchStartUnits) || 0),
        forcedMarchEpochStartDistance: Math.max(0, Number(routeForcedMarchEpochStartDistance) || 0)
      } : {})
    }, requestId ? (completion?{id:String(requestId),kind:"long",gameHour:worldTimeHours,eligibleUids:completion.eligibleUids}:{id:String(requestId),kind:"short"}) : null);
    if(completion){
      window.dndLongRestClock={completedHour:worldTimeHours,eventId:String(requestId)};
      window.refreshCampControls?.();
    }
  } catch (error) {
    routeRestResetDistances = previousRestResetDistances;
    routeRestElapsedCarryUnits = previousRestElapsedCarryUnits;
    routeForcedSegments = previousForcedSegments;
    routeForcedMarch = previousForcedMarch;
    routeForcedMarchPendingExit = previousForcedMarchPendingExit;
    routeForcedMarchStartDistance = previousForcedMarchStartDistance;
    routeForcedMarchStartUnits = previousForcedMarchStartUnits;
    routeForcedMarchEpochStartDistance = previousForcedMarchEpochStartDistance;
    window.partyPlaybackState = state;
    renderPartyPlaybackState(state);
    if (action === "camp" && typeof window.updateRouteLine === "function") {
      window.updateRouteLine(null);
      updatePartyPlaybackRouteTokens(currentDistance);
    }
    console.error("Не удалось сохранить отдых:", error);
    if(completion)throw error;
  }
}
let routeStatus = null;
let routeConfirmButton = null;
// Последняя опубликованная геометрия нужна, чтобы при повторном подтверждении
// проигрывать только новый/изменённый хвост маршрута.
let lastConfirmedRoutePointSnapshot = [];
// Прогресс уже начатой анимации сохраняется при возврате в редактор.
// После редактирования продолжим с этой точки, только если весь пройденный
// участок геометрически и семантически остался неизменным.
let pendingRouteResumeState = null;
let pendingRoutePlaybackResumeDistance = null;
let pendingRoutePlaybackResumeCampRequired = false;
// Контрольная точка, к которой редактор подтвердённого маршрута вернул
// путь. При следующем подтверждении новая анимация должна продолжиться
// именно от неё, даже если прежний маршрут уже полностью анимирован.
let lastCursorPosition = null;
Object.defineProperty(window, "lastCursorPosition", {
  configurable: true,
  get: function() { return lastCursorPosition; },
  set: function(value) { lastCursorPosition = value; }
});

// Анимация маршрута. Линия раскрывается последовательно от начала
// нового отрезка к его концу; жетоны синхронизированы с достижением
// пунктиром их позиции. Перерисовка не сбрасывает анимацию.
let routeMarkerAnimations = [];
const routeRevealFadeDuration = 520; // прежняя длительность появления жетонов
const routeLineRevealFadeDuration = 220; // плавное появление отдельного штриха
const routeLineDashLength = 8;
const routeLineDashGap = 10;
const routeLineDashStep = routeLineDashLength + routeLineDashGap;
const routeLineFirstDashDelay = 240; // пауза между первыми штрихами
const routeLineDashAcceleration = 1.5; // ускорение плавнее, чтобы конец маршрута не сливался
const routeLineMinimumDashDelay = 120; // более спокойная максимальная скорость штрихов
let settlementTraceDashInterval = routeLineMinimumDashDelay;

// Эти параметры также нужны обработчикам обводки поселений,
// которые находятся вне блока создания маркера отряда.
window.routeLineDashStep = routeLineDashStep;
window.routeLineRevealFadeDuration = routeLineRevealFadeDuration;
window.routeLineFirstDashDelay = routeLineFirstDashDelay;
window.routeLineDashAcceleration = routeLineDashAcceleration;
window.routeLineMinimumDashDelay = routeLineMinimumDashDelay;
window.settlementTraceDashInterval = settlementTraceDashInterval;

// Прежний опорный масштаб -1 сохраняет скорость анимации между устройствами.
// Минимальный масштаб теперь зависит от размера экрана.
// Штрих имеет постоянный экранный размер, поэтому для одинаковой
// скорости движения по самой карте временной интервал корректируется
// обратно пропорционально масштабу относительно средней точки.
function getRouteZoomProgress() {
  if (!map || typeof map.getZoom !== "function") return 0.5;
  const minZoom = typeof map.getMinZoom === "function" ? map.getMinZoom() : -2;
  const maxZoom = typeof map.getMaxZoom === "function" ? map.getMaxZoom() : 0;
  if (!(maxZoom > minZoom)) return 0.5;
  return Math.max(0, Math.min(1, (map.getZoom() - minZoom) / (maxZoom - minZoom)));
}
window.getRouteZoomProgress = getRouteZoomProgress;

function getRouteZoomSpeedMultiplier() {
  if (!map || typeof map.getZoomScale !== "function") return 1;
  const referenceZoom = -1;
  const zoomScale = map.getZoomScale(map.getZoom(), referenceZoom);
  return Number.isFinite(zoomScale) && zoomScale > 0 ? 1 / zoomScale : 1;
}
window.getRouteZoomSpeedMultiplier = getRouteZoomSpeedMultiplier;

window.getRouteRevealDurationForCurrentRoute = function(startDistance = 0) {
  if (!Array.isArray(routePoints) || routePoints.length < 2) return 5000;
  const displayPoints = createRouteDisplayPoints(routePoints, []);
  const displayLength = getRouteTravelLength(displayPoints);
  const routeLength = getRouteTravelLength(routePoints);
  const rawStart = Math.max(0, Math.min(routeLength, Number(startDistance) || 0));
  const displayStart = routeLength > 0.001
    ? rawStart / routeLength * displayLength : 0;
  const screenStart = getRouteScreenDistanceAtDistance(displayPoints, displayStart);
  const screenEnd = getRouteScreenDistanceAtDistance(displayPoints, displayLength);
  const screenLength = Math.max(0, screenEnd - screenStart);
  const lineDuration = getRouteLineRevealDuration(screenLength);
  return lineDuration + routeRevealFadeDuration;
};

// Задержка каждого штриха считается от начала линии. С каждым штрихом
// интервал немного сокращается, пока не достигнет безопасного минимума.
// Затем весь интервал нормализуется относительно среднего масштаба.
function getRouteLineRevealDelay(dashIndex) {
  const safeDashIndex = Math.max(0, Number(dashIndex) || 0);
  const wholeDashCount = Math.floor(safeDashIndex);
  const fractionalDash = safeDashIndex - wholeDashCount;
  let delay = 0;
  for (let i = 0; i < wholeDashCount; i++) {
    delay += Math.max(
      routeLineMinimumDashDelay,
      routeLineFirstDashDelay - i * routeLineDashAcceleration
    );
  }
  // На максимальном зуме экранных штрихов больше, чем опорных.
  // Дробная часть не даёт нескольким соседним штрихам получить один
  // и тот же момент появления.
  if (fractionalDash > 0) {
    const nextInterval = Math.max(
      routeLineMinimumDashDelay,
      routeLineFirstDashDelay - wholeDashCount * routeLineDashAcceleration
    );
    delay += nextInterval * fractionalDash;
  }
  return delay;
}

function getRouteLineRevealDuration(screenLength) {
  if (screenLength <= 0) return routeLineRevealFadeDuration;
  // Приводим экранную длину к средней точке зума. Поэтому длительность
  // одного и того же маршрута не меняется при приближении/отдалении.
  const referenceLength = screenLength * getRouteZoomSpeedMultiplier();
  const lastDashIndex = Math.max(0, Math.floor((referenceLength - 2) / routeLineDashStep));
  return getRouteLineRevealDelay(lastDashIndex) + routeLineRevealFadeDuration;
}

function getSynchronizedRouteNow() {
  return typeof window.getRouteSynchronizedNow === "function"
    ? window.getRouteSynchronizedNow() : Date.now();
}
// Firebase callbacks and the map playback code can live in different scopes.
// Publish the clock helper explicitly so both can use the same synchronized time.
window.getSynchronizedRouteNow = getSynchronizedRouteNow;

function stopRouteMarkerAnimation() {
  routeMarkerAnimations.forEach(animation => {
    if (animation.timer) clearTimeout(animation.timer);
  });
  routeMarkerAnimations = [];
  syncRouteLaunchControls();
}

// Фиксируем фактическую точку, до которой дошла линия на момент нажатия
// шестерёнки. Возвращаем не обрезанный маршрут, а только контрольную копию
// уже пройденной геометрии для сравнения после редактирования.
function captureRouteRevealProgressForEditing() {
  const animation = routeMarkerAnimations
    .filter(item => item && item.end > item.start + 0.001)
    .sort((a, b) => b.startedAtEpoch - a.startedAtEpoch)[0];
  if (!animation) return null;

  const elapsed = window.getSynchronizedRouteNow() - animation.startedAtEpoch;
  // Снимок полного маршрута создаём ДО проверки elapsed: если редактор
  // открыт в первые 800 мс, pending-состояние всё равно должно содержать
  // всю исходную геометрию, а не только стартовую точку.
  const routeSnapshot = routePoints.map((point, index) => ({
    lat: Number(point.lat), lng: Number(point.lng),
    segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
    settlementId: point._routeSettlementId || null,
    ...getRoutePointTravelSettingsSnapshot(point, index)
  }));
  if (elapsed <= 0) {
    const prefix = getRoutePointsUpToDistance(routePoints, animation.start).map((point, index) => ({
      lat: Number(point.lat), lng: Number(point.lng),
      segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
      settlementId: point._routeSettlementId || null,
      ...getRoutePointTravelSettingsSnapshot(point, index)
    }));
    return { distance: animation.start, prefix, routeSnapshot };
  }

  let low = animation.start;
  let high = animation.end;
  // Инвертируем временную шкалу штрихов: находим расстояние,
  // до которого линия уже успела полностью проявиться.
  for (let i = 0; i < 36; i++) {
    const mid = (low + high) / 2;
    const progress = getRouteAnimationScreenProgress(animation, mid);
    const revealAt = getRouteAnimationRevealTime(animation, progress) + routeLineRevealFadeDuration;
    if (revealAt <= elapsed) low = mid;
    else high = mid;
  }
  const distance = Math.max(animation.start, Math.min(animation.end, low));
  const prefix = getRoutePointsUpToDistance(routePoints, distance).map((point, index) => ({
    lat: Number(point.lat), lng: Number(point.lng),
    segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
    settlementId: point._routeSettlementId || null,
    ...getRoutePointTravelSettingsSnapshot(point, index)
  }));
  return { distance, prefix, routeSnapshot };
}

// Точка продолжения ограничена двумя условиями: фактическим прогрессом
// анимации и последним общим узлом старого и нового маршрутов. Полный снимок
// вершин нужен, чтобы изменение сегмента после Б не заставляло сравнивать
// интерполированную точку старого сегмента Б–С с новой геометрией Б–В.
function getRouteResumeDistanceAtLastCommonPoint(points, resumeState) {
  if (!resumeState || !Number.isFinite(Number(resumeState.distance))) return 0;

  const totalLength = getRouteTravelLength(points);
  const progressDistance = Math.max(0, Math.min(Number(resumeState.distance), totalLength));
  const savedRoute = Array.isArray(resumeState.routeSnapshot) && resumeState.routeSnapshot.length
    ? resumeState.routeSnapshot
    : resumeState.prefix;
  if (!Array.isArray(savedRoute) || !savedRoute.length || !Array.isArray(points) || !points.length) return 0;

  const positionTolerance = 0.00001;
  const parameterTolerance = 0.000001;
  const samePoint = (a, b) =>
    Math.abs(Number(a.lat) - Number(b.lat)) <= positionTolerance &&
    Math.abs(Number(a.lng) - Number(b.lng)) <= positionTolerance;
  const samePointMetadata = (current, saved, index) => {
    const currentMode = index > 0 ? getRouteSegmentMode(current) : "normal";
    const savedMode = saved.segmentMode || "normal";
    const currentSettlementId = current._routeSettlementId || null;
    if (currentMode !== savedMode ||
        String(currentSettlementId || "") !== String(saved.settlementId || "")) return false;
    if (index <= 0) return true;
    const savedPace = saved.segmentPace || routePace;
    const savedReduced = saved.segmentSpeedReduced !== undefined
      ? Boolean(saved.segmentSpeedReduced) : routeSpeedReduced;
    return getRouteSegmentPace(current) === savedPace &&
      getRouteSegmentSpeedReduced(current) === savedReduced;
  };
  const projectOnSegment = (point, start, end) => {
    const dx = Number(end.lng) - Number(start.lng);
    const dy = Number(end.lat) - Number(start.lat);
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared < 1e-12) {
      return samePoint(point, start) ? { t: 0, error: 0 } : null;
    }
    const px = Number(point.lng) - Number(start.lng);
    const py = Number(point.lat) - Number(start.lat);
    const t = (px * dx + py * dy) / lengthSquared;
    if (t < -parameterTolerance || t > 1 + parameterTolerance) return null;
    const clampedT = Math.max(0, Math.min(1, t));
    const projectedLng = Number(start.lng) + dx * clampedT;
    const projectedLat = Number(start.lat) + dy * clampedT;
    return {
      t: clampedT,
      error: Math.hypot(Number(point.lng) - projectedLng, Number(point.lat) - projectedLat)
    };
  };

  // Первая точка нового маршрута должна совпадать с началом старого.
  if (!samePoint(points[0], savedRoute[0]) || !samePointMetadata(points[0], savedRoute[0], 0)) {
    return 0;
  }

  let commonPointCount = 1;
  let commonDistance = 0;
  let lastOldSegmentIndex = -1;
  let lastOldSegmentT = 0;
  const comparisons = [{
    index: 0,
    old: { lat: Number(savedRoute[0].lat), lng: Number(savedRoute[0].lng), segmentMode: savedRoute[0].segmentMode || "normal", settlementId: savedRoute[0].settlementId || null },
    current: { lat: Number(points[0].lat), lng: Number(points[0].lng), segmentMode: "normal", settlementId: points[0]._routeSettlementId || null },
    samePosition: true,
    sameMetadata: true,
    matchedOldSegment: 0,
    matchedOldSegmentT: 0
  }];

  // Сравниваем не только вершины, но и геометрию сегментов. Редактор может
  // превратить точку привала, лежавшую внутри старого отрезка, в отдельную
  // вершину нового маршрута. Такая точка остаётся общей, даже если в старом
  // routeSnapshot она не была отдельной записью.
  for (let i = 1; i < points.length; i++) {
    const currentStart = points[i - 1];
    const currentEnd = points[i];
    const currentMode = getRouteSegmentMode(currentEnd);
    const currentSettlementId = currentEnd._routeSettlementId || null;
    let match = null;

    const firstCandidateSegment = Math.max(0, lastOldSegmentIndex);
    const lastCandidateSegment = Math.min(savedRoute.length - 2, lastOldSegmentIndex + 1);
    for (let j = firstCandidateSegment; j <= lastCandidateSegment; j++) {
      const oldStart = savedRoute[j];
      const oldEnd = savedRoute[j + 1];
      const oldMode = oldEnd.segmentMode || "normal";
      const oldPace = oldEnd.segmentPace || routePace;
      const oldReduced = oldEnd.segmentSpeedReduced !== undefined
        ? Boolean(oldEnd.segmentSpeedReduced) : routeSpeedReduced;
      if (currentMode !== oldMode ||
          getRouteSegmentPace(currentEnd) !== oldPace ||
          getRouteSegmentSpeedReduced(currentEnd) !== oldReduced) continue;

      const startProjection = projectOnSegment(currentStart, oldStart, oldEnd);
      const endProjection = projectOnSegment(currentEnd, oldStart, oldEnd);
      if (!startProjection || !endProjection ||
          startProjection.error > positionTolerance || endProjection.error > positionTolerance ||
          endProjection.t < startProjection.t - parameterTolerance) continue;

      // При переходе на следующий старый сегмент начало нового отрезка
      // обязано находиться ровно в общей старой вершине.
      if (j > lastOldSegmentIndex &&
          (lastOldSegmentIndex >= 0 && lastOldSegmentT < 1 - parameterTolerance ||
           startProjection.t > parameterTolerance)) continue;
      if (j === lastOldSegmentIndex &&
          startProjection.t < lastOldSegmentT - parameterTolerance) continue;

      const endsAtOldVertex = endProjection.t >= 1 - parameterTolerance;
      const settlementMatches = endsAtOldVertex
        ? String(currentSettlementId || "") === String(oldEnd.settlementId || "")
        : !currentSettlementId;
      if (!settlementMatches) continue;

      match = { oldSegmentIndex: j, startT: startProjection.t, endT: endProjection.t };
      break;
    }

    if (!match) {
      comparisons.push({
        index: i,
        current: { lat: Number(currentEnd.lat), lng: Number(currentEnd.lng), segmentMode: currentMode, settlementId: currentSettlementId },
        matchedOldSegment: null,
        sameGeometry: false
      });
      break;
    }

    lastOldSegmentIndex = match.oldSegmentIndex;
    lastOldSegmentT = match.endT;
    commonPointCount++;
    commonDistance = getRouteTravelLength(points.slice(0, i + 1));
    comparisons.push({
      index: i,
      oldSegment: match.oldSegmentIndex,
      oldSegmentStartT: match.startT,
      oldSegmentEndT: match.endT,
      current: { lat: Number(currentEnd.lat), lng: Number(currentEnd.lng), segmentMode: currentMode, settlementId: currentSettlementId },
      sameGeometry: true
    });
  }

  const resumeDistance = Math.min(progressDistance, commonDistance);
  return resumeDistance;
}

function beginRouteMarkerAnimation(startDistance, endDistance, sharedStartedAt, sharedDuration) {
  const length = endDistance - startDistance;
  if (length < 0.001) return;

  const routeTotalLength = getRouteTravelLength(routePoints);
  const displayPoints = createRouteDisplayPoints(routePoints, []);
  const displayTotalLength = getRouteTravelLength(displayPoints);
  const displayStart = routeTotalLength > 0.001
    ? startDistance / routeTotalLength * displayTotalLength : 0;
  const displayEnd = routeTotalLength > 0.001
    ? endDistance / routeTotalLength * displayTotalLength : displayTotalLength;
  const lineStartScreen = getRouteScreenDistanceAtDistance(displayPoints, displayStart);
  const lineEndScreen = getRouteScreenDistanceAtDistance(displayPoints, displayEnd);
  const lineScreenLength = Math.max(0, lineEndScreen - lineStartScreen);
  const referenceLength = lineScreenLength * getRouteZoomSpeedMultiplier();
  const referenceLastDashIndex = Math.max(
    0, Math.floor((referenceLength - 2) / routeLineDashStep)
  );
  const lineRevealDuration = getRouteLineRevealDelay(referenceLastDashIndex) + routeLineRevealFadeDuration;
  // Общая длительность приходит от инициатора. На другом устройстве
  // экранная геометрия может отличаться на доли пикселя (особенно после
  // округления Leaflet), поэтому не позволяем локальному последнему штриху
  // оказаться за пределами общего таймера завершения.
  const locallyRequiredDuration = lineRevealDuration + routeRevealFadeDuration;
  const duration = Number(sharedDuration) > 0
    ? Math.max(Number(sharedDuration), locallyRequiredDuration)
    : locallyRequiredDuration;
  const startedAtEpoch = Number(sharedStartedAt) > 0
    ? Number(sharedStartedAt) : window.getSynchronizedRouteNow() + 500;

  const animation = {
    start: startDistance,
    end: endDistance,
    routeTotalLength,
    displayTotalLength,
    displayPoints,
    lineStartScreen,
    lineEndScreen,
    referenceLastDashIndex,
    startedAtEpoch,
    // Сохраняем исходную длительность, полученную от инициатора:
    // локальная геометрия может потребовать её немного увеличить.
    sharedDuration: Number(sharedDuration) > 0 ? Number(sharedDuration) : 0,
    duration,
    timer: null
  };

  const elapsed = window.getSynchronizedRouteNow() - startedAtEpoch;
  // Если событие пришло уже после завершения, показываем готовый маршрут,
  // а не запускаем устаревшую анимацию с нуля.
  if (elapsed >= duration) {
    return;
  }

  routeMarkerAnimations.push(animation);
  syncRouteLaunchControls();
  animation.timer = setTimeout(function() {
    routeMarkerAnimations = routeMarkerAnimations.filter(item => item !== animation);
    syncRouteLaunchControls();
    updateRouteLine(lastCursorPosition);
  }, Math.max(0, duration - elapsed));
}

// Firebase-модуль использует этот метод, чтобы дождаться окончания
// общей анимации маршрута перед обводкой конечного поселения.
window.isRouteRevealRunning = function() {
  return routeMarkerAnimations.length > 0;
};

// На первом этапе управления блокируем запуск движения, пока всем клиентам
// ещё показывается анимация построения линии маршрута.
function syncRouteLaunchControls() {
  if (!routeLaunchPanel) return;
  const state = window.partyPlaybackState;
  const animationRunning = routeMarkerAnimations.length > 0;
  const playing = Boolean(state && state.status === "playing");
  const paused = Boolean(state && state.status === "paused");
  const campRequired = Boolean(state && state.campRequired);
  const terminalCityPaused = isTerminalSettlementPaused(state);
  const routeTotal = Array.isArray(routePoints) && routePoints.length >= 2
    ? getRouteTravelLength(routePoints) : 0;
  const reachedRouteEnd = Boolean(state && state.status === "paused" && routeTotal > 0.001 &&
    Number(state.startDistance) >= routeTotal - 0.001);
  const eventOpen=!!(state?.campEncounter||state?.travelEvent);
  const playUnavailable = animationRunning || playing || campRequired || terminalCityPaused || reachedRouteEnd || eventOpen;
  const pausedAtIntermediateCity = Boolean(paused && state &&
    state.intermediateSettlementReached && state.intermediateSettlementId != null);
  const pausedMarkerInsideSettlement = Boolean(paused && window.partyMarker &&
    (window.settlementAreas || []).some(area =>
      Array.isArray(area.points) && area.points.length >= 3 &&
      typeof window.pointInSettlement === "function" &&
      window.pointInSettlement(window.partyMarker.getLatLng(), area.points)
    ));
  const pausedInsideSettlement = paused && !pausedAtIntermediateCity &&
    (Boolean(window.partyMarkerHiddenForSettlementExit) || pausedMarkerInsideSettlement);
  const editUnavailable = animationRunning || playing || terminalCityPaused || reachedRouteEnd || pausedInsideSettlement || eventOpen;
  const playButton = routeLaunchPanel.querySelector("#route-party-play");
  const editButton = routeLaunchPanel.querySelector("#route-party-edit");
  const campButton = routeLaunchPanel.querySelector("#route-party-camp");
  const shortRestButton = routeLaunchPanel.querySelector("#route-party-short-rest");
  const elapsedTimeButton = routeLaunchPanel.querySelector("#route-party-elapsed-time");
  const safetySlider = routeLaunchPanel.querySelector("#route-party-camp-safety-slider");
  if (playButton) {
    playButton.disabled = playUnavailable;
    playButton.classList.toggle("disabled", playUnavailable);
    playButton.setAttribute("aria-disabled", playUnavailable ? "true" : "false");
  }
  // Во время раскрытия маршрута все действия, кроме кнопки паузы,
  // заблокированы до полного завершения анимации.
  if (editButton) editButton.disabled = editUnavailable;
  const confirmationOpen = Boolean(partyActionConfirmationId || partyActionConfirmationSubmitting);
  if (campButton) {
    const availability=campControlState({ready:window.dndLongRestClockReady,clock:window.dndLongRestClock,
      now:window.getPartyGameTimeHours?.(state),paused,campRequired,animationRunning,confirmationOpen,pending:eventOpen});
    campButton.disabled=availability.disabled;
    campButton.classList.toggle("active",availability.active);
    campButton.setAttribute("aria-pressed",String(availability.active));
    campButton.setAttribute("aria-disabled",String(availability.disabled));
    const diagnosis=campClockDiagnostic({ready:window.dndLongRestClockReady,error:window.dndLongRestClockError,
      clock:window.dndLongRestClock,now:window.getPartyGameTimeHours?.(state),paused,animationRunning,confirmationOpen:confirmationOpen&&partyActionConfirmationType!=="time",pending:eventOpen});
    campButton.title=availability.disabled?diagnosis.reason==="available"?"Закрой окно подтверждения":diagnosis.message:"Разбить лагерь и отдохнуть 8 часов";
    const clockStatus=partyActionConfirmationOverlay?.querySelector("#party-camp-clock-status");
    if(clockStatus&&partyActionConfirmationType==="time"){
      clockStatus.textContent=diagnosis.details+"\n"+diagnosis.message;
      const until=partyActionConfirmationOverlay.querySelector("#party-action-until-camp");
      until.disabled=partyActionConfirmationSubmitting||!Number.isFinite(availability.wait)||availability.wait<=0;
      until.title=diagnosis.message;
    }
    campButton.setAttribute("aria-label",campButton.title);
  }
  if (shortRestButton) shortRestButton.disabled = animationRunning || !paused || confirmationOpen || eventOpen;
  if (elapsedTimeButton) elapsedTimeButton.disabled = animationRunning || !paused || confirmationOpen || eventOpen;
  if (safetySlider) safetySlider.disabled = animationRunning || !paused || eventOpen;
}
window.refreshCampControls=syncRouteLaunchControls;

// При зуме меняется только экранная геометрия штрихов. Общие время старта,
// длительность и текущий прогресс остаются неизменными для всех клиентов.
function rebaseRouteMarkerAnimationsForZoom() {
  routeMarkerAnimations.forEach(animation => {
    const displayStart = animation.routeTotalLength > 0.001
      ? animation.start / animation.routeTotalLength * animation.displayTotalLength : 0;
    const displayEnd = animation.routeTotalLength > 0.001
      ? animation.end / animation.routeTotalLength * animation.displayTotalLength
      : animation.displayTotalLength;
    animation.lineStartScreen = getRouteScreenDistanceAtDistance(
      animation.displayPoints, displayStart
    );
    animation.lineEndScreen = getRouteScreenDistanceAtDistance(
      animation.displayPoints, displayEnd
    );
  });
}

function getRouteMarkerAnimation(distance) {
  const now = window.getSynchronizedRouteNow();
  let matchingAnimation = null;

  routeMarkerAnimations.forEach(animation => {
    const elapsed = now - animation.startedAtEpoch;
    const isInsideRange =
      distance > animation.start + 0.05 &&
      distance <= animation.end + 0.01;

    if (
      isInsideRange && elapsed < animation.duration &&
      (!matchingAnimation || animation.startedAtEpoch > matchingAnimation.startedAtEpoch)
    ) {
      matchingAnimation = animation;
    }
  });

  return matchingAnimation;
}

function shouldAnimateRouteMarker(distance) {
  return Boolean(getRouteMarkerAnimation(distance));
}

// Возвращает задержку до появления жетона. Он начинает проявляться
// только после того, как пунктир дошёл до соответствующей позиции.
// Рассчитывает время внутри текущего участка маршрута. Каждая завершённая
// городская обводка начинает новую временную шкалу: следующий участок снова
// отсчитывает штрихи от нуля, не наследуя накопленный индекс предыдущего.
function getRouteAnimationRevealTime(animation, screenProgress) {
  if (!animation) return 0;

  const progress = Math.max(0, Math.min(1, Number(screenProgress) || 0));
  const pauses = Array.isArray(animation.settlementPauses)
    ? animation.settlementPauses : [];
  let segmentStart = 0;
  let elapsedOffset = 0;
  let acceleratedRevealTime = null;

  pauses.forEach(pause => {
    const boundaryProgress = Math.max(
      segmentStart,
      Math.min(1, Number(pause.progress) || 0)
    );
    const resumeProgress = Math.max(
      boundaryProgress,
      Math.min(1, Number(pause.resumeProgress ?? boundaryProgress) || boundaryProgress)
    );
    const acceleratedStartProgress = Number(pause.acceleratedStartProgress);
    const transitSpeedMultiplier = Math.max(1, Number(pause.transitSpeedMultiplier) || 1);
    const hasAcceleratedTransit = Number.isFinite(acceleratedStartProgress) &&
      acceleratedStartProgress < boundaryProgress - 0.0001 && transitSpeedMultiplier > 1;

    // Внутри видимого контура ускоряем только скрытые транзитные штрихи.
    // За пределами этого интервала используется обычный темп маршрута.
    if (progress <= boundaryProgress + 0.0001) {
      if (hasAcceleratedTransit && progress > acceleratedStartProgress) {
        const startDashIndex = Math.max(
          0, (acceleratedStartProgress - segmentStart) * animation.referenceLastDashIndex
        );
        const currentDashIndex = Math.max(
          startDashIndex, (progress - segmentStart) * animation.referenceLastDashIndex
        );
        const startDelay = getRouteLineRevealDelay(startDashIndex);
        const currentDelay = getRouteLineRevealDelay(currentDashIndex);
        acceleratedRevealTime = elapsedOffset + startDelay +
          (currentDelay - startDelay) / transitSpeedMultiplier;
      }
      return;
    }

    // Время завершения участка опирается на тот же дискретный штрих,
    // который использует getRouteBoundaryArrivalDelay. Для скрытого
    // прохода учитываем ускоренную, а не исходную длительность.
    const boundaryDashProgress = Math.max(
      segmentStart,
      Math.min(boundaryProgress, Number(pause.boundaryDashProgress ?? boundaryProgress) || 0)
    );
    const completedSegmentDashIndex = Math.max(
      0, (boundaryDashProgress - segmentStart) * animation.referenceLastDashIndex
    );
    let completedSegmentDelay = getRouteLineRevealDelay(completedSegmentDashIndex);
    if (hasAcceleratedTransit) {
      const startDashIndex = Math.max(
        0, (acceleratedStartProgress - segmentStart) * animation.referenceLastDashIndex
      );
      const startDelay = getRouteLineRevealDelay(startDashIndex);
      completedSegmentDelay = startDelay +
        (completedSegmentDelay - startDelay) / transitSpeedMultiplier;
    }
    elapsedOffset += completedSegmentDelay +
      routeLineRevealFadeDuration + Math.max(0, Number(pause.duration) || 0);
    segmentStart = resumeProgress;
  });

  if (acceleratedRevealTime !== null) return acceleratedRevealTime;

  const localDashIndex = Math.max(
    0, (progress - segmentStart) * animation.referenceLastDashIndex
  );
  return elapsedOffset + getRouteLineRevealDelay(localDashIndex);
}

function getRouteAnimationScreenDistance(animation, distance) {
  if (!animation) return 0;
  const displayDistance = animation.routeTotalLength > 0.001
    ? Math.max(0, Math.min(animation.displayTotalLength,
        distance / animation.routeTotalLength * animation.displayTotalLength))
    : 0;
  return getRouteScreenDistanceAtDistance(animation.displayPoints, displayDistance);
}

function getRouteAnimationScreenProgress(animation, distance) {
  if (!animation) return 0;
  const screenDistance = getRouteAnimationScreenDistance(animation, distance);
  const screenRange = Math.max(0.001, animation.lineEndScreen - animation.lineStartScreen);
  return Math.max(0, Math.min(1,
    (screenDistance - animation.lineStartScreen) / screenRange
  ));
}

// Возвращает прогресс именно того экранного штриха, который должен
// достичь жетона. Если жетон попал в промежуток между штрихами,
// используем следующий штрих, а не предыдущий.
function getRouteAnimationDashProgressAtDistance(
  animation,
  distance,
  nextAfterBoundary = false,
  forBoundaryArrival = false
) {
  if (!animation) return 0;
  const screenRange = Math.max(0.001, animation.lineEndScreen - animation.lineStartScreen);
  const relativeDistance = Math.max(0,
    Math.min(screenRange, getRouteAnimationScreenDistance(animation, distance) - animation.lineStartScreen)
  );
  let dashIndex = Math.floor(relativeDistance / routeLineDashStep);
  const offsetInStep = relativeDistance - dashIndex * routeLineDashStep;

  if (nextAfterBoundary) {
    // Город завершает текущий штрих. Следующий участок начинается
    // с первого нового штриха строго после точки входа.
    dashIndex += 1;
  } else if (!forBoundaryArrival && offsetInStep > routeLineDashLength + 0.001) {
    // Жетон в промежутке: ждём ближайший штрих впереди него.
    // Для границы города это правило не подходит: следующий штрих уже
    // может находиться за городом и не входит в участок до обводки.
    dashIndex += 1;
  }

  let actualLastDashIndex = Math.max(
    0, Math.floor((screenRange - 0.01) / routeLineDashStep)
  );
  if (screenRange - actualLastDashIndex * routeLineDashStep < 0.5) {
    actualLastDashIndex = Math.max(0, actualLastDashIndex - 1);
  }
  dashIndex = Math.max(0, Math.min(actualLastDashIndex, dashIndex));
  return Math.max(0, Math.min(1, dashIndex * routeLineDashStep / screenRange));
}

// Момент, когда линия полностью дошла до точки: нужен для запуска
// городской обводки. В отличие от жетонов, здесь нет опережающего появления.
function getRouteBoundaryArrivalDelay(distance) {
  const animation = getRouteMarkerAnimation(distance);
  if (!animation) return null;
  // Город должен ждать тот же реальный экранный штрих, которого ждут жетоны.
  // Непрерывный progress мог запускать обводку раньше времени, если граница
  // попадала в промежуток между штрихами пунктира.
  const dashProgress = getRouteAnimationDashProgressAtDistance(
    animation, distance, false, true
  );
  const arrivalTime = getRouteAnimationRevealTime(animation, dashProgress) +
    routeLineRevealFadeDuration;
  return arrivalTime - (window.getSynchronizedRouteNow() - animation.startedAtEpoch);
}
window.getRouteBoundaryArrivalDelay = getRouteBoundaryArrivalDelay;

function getRouteMarkerAnimationDelay(distance) {
  const animation = getRouteMarkerAnimation(distance);
  if (!animation) return null;
  // Используем тот же индекс реального экранного штриха, который
  // рассчитывает drawRoutePiece. Не округляем долю всего маршрута.
  const dashProgress = getRouteAnimationDashProgressAtDistance(animation, distance, false);
  const lineRevealTime = getRouteAnimationRevealTime(animation, dashProgress);
  const elapsed = window.getSynchronizedRouteNow() - animation.startedAtEpoch;

  // Жетоны используют ту же временную шкалу штрихов, что и линия.
  // Сохраняем прежнее небольшое опережение на 25 мс и не добавляем
  // отдельную задержку после поселений: она заставляла жетоны отставать
  // от уже проявившейся линии.
  return lineRevealTime - 25 - elapsed;
}

// Добавляет остановки общей шкалы анимации на выходах из поселений.
// Внутренние скрытые участки успевают пройти параллельно сухой кисти.
function refreshRouteAnimationTiming(animation) {
  if (!animation) return;

  const lineScreenLength = Math.max(0, animation.lineEndScreen - animation.lineStartScreen);
  const referenceLength = lineScreenLength * getRouteZoomSpeedMultiplier();
  animation.referenceLastDashIndex = Math.max(
    0, Math.floor((referenceLength - 2) / routeLineDashStep)
  );

  const pauses = Array.isArray(animation.settlementPauses)
    ? animation.settlementPauses : [];
  pauses.forEach(pause => {
    if (Number.isFinite(Number(pause.distance))) {
      pause.progress = getRouteAnimationScreenProgress(animation, Number(pause.distance));
      // Граница завершает последний штрих ДО поселения, а следующий
      // участок начинается с первого штриха ПОСЛЕ него. Оба значения
      // рассчитываются по той же экранной сетке, что и drawRoutePiece.
      pause.boundaryDashProgress = getRouteAnimationDashProgressAtDistance(
        animation, Number(pause.distance), false, true
      );
      pause.resumeProgress = getRouteAnimationDashProgressAtDistance(
        animation, Number(pause.distance), true
      );
    }
  });
  pauses.sort((a, b) => a.progress - b.progress);

  const lineRevealDuration = getRouteLineRevealDelay(animation.referenceLastDashIndex) +
    routeLineRevealFadeDuration;
  const locallyRequiredDuration = lineRevealDuration + routeRevealFadeDuration;
  const baseDuration = Math.max(Number(animation.sharedDuration) || 0, locallyRequiredDuration);
  animation.duration = baseDuration;

  if (pauses.length) {
    const totalPause = pauses.reduce((sum, pause) =>
      sum + Math.max(0, Number(pause.duration) || 0), 0
    );
    const segmentedDuration = getRouteAnimationRevealTime(animation, 1) +
      routeLineRevealFadeDuration * 2;
    animation.duration = Math.max(baseDuration + totalPause, segmentedDuration);
  }

  const elapsed = window.getSynchronizedRouteNow() - animation.startedAtEpoch;
  if (elapsed >= animation.duration) return;
  if (animation.timer) clearTimeout(animation.timer);
  animation.timer = setTimeout(function() {
    routeMarkerAnimations = routeMarkerAnimations.filter(item => item !== animation);
    // После уточнения геометрии таймер завершения может быть переустановлен.
    // Синхронизируем кнопку и в этом пути завершения анимации.
    syncRouteLaunchControls();
    updateRouteLine(lastCursorPosition);
  }, Math.max(0, animation.duration - elapsed));
}

// После построения общей геометрии синхронизируем с ней временную шкалу.
// Это важно: сама линия использует protectedDistances (привалы, границы
// местности и маркеры), а прежняя шкала жетонов строила сглаженную копию
// маршрута без этих ограничений. На длинных маршрутах расхождение копилось.
function syncRouteAnimationGeometry(displayPoints, routeLength, displayLength) {
  if (!Array.isArray(displayPoints) || displayPoints.length < 2) return;
  routeMarkerAnimations.forEach(animation => {
    if (Math.abs(animation.routeTotalLength - routeLength) > 0.01) return;

    animation.displayPoints = displayPoints;
    animation.displayTotalLength = displayLength;
    const displayStart = animation.routeTotalLength > 0.001
      ? animation.start / animation.routeTotalLength * displayLength : 0;
    const displayEnd = animation.routeTotalLength > 0.001
      ? animation.end / animation.routeTotalLength * displayLength : displayLength;
    animation.lineStartScreen = getRouteScreenDistanceAtDistance(displayPoints, displayStart);
    animation.lineEndScreen = getRouteScreenDistanceAtDistance(displayPoints, displayEnd);
    refreshRouteAnimationTiming(animation);
  });
}

window.setRouteSettlementAnimationPauses = function(checkpoints) {
  const animation = routeMarkerAnimations[routeMarkerAnimations.length - 1];
  if (!animation) return;

  // Сначала упорядочиваем поселения по маршруту. Важно считать скрытый
  // транзит относительно начала ТЕКУЩЕГО участка, а не от начала всего
  // маршрута: после каждого города шкала штрихов начинается заново.
  const orderedCheckpoints = (Array.isArray(checkpoints) ? checkpoints : [])
    .map(item => ({ ...item, distance: Number(item.distance) }))
    .sort((a, b) => a.distance - b.distance);

  let segmentStart = 0;
  animation.settlementPauses = orderedCheckpoints.map(item => {
    const distance = item.distance;
    const boundaryDashProgress = getRouteAnimationDashProgressAtDistance(
      animation, distance, false, true
    );
    const startDistance = Number(item.startDistance);
    let transitDuration = 0;
    let acceleratedStartProgress = null;
    const transitSpeedMultiplier = 2.5;

    // Ускоряем только скрытый участок от входа до выхода из текущего
    // поселения. Индексы обязательно локальные: предыдущие города уже
    // сбросили шкалу и не должны влиять на длительность этого транзита.
    if (Number.isFinite(startDistance) && distance > startDistance + 0.001) {
      acceleratedStartProgress = Math.max(
        segmentStart,
        getRouteAnimationDashProgressAtDistance(animation, startDistance, false, true)
      );
      const startDashIndex = Math.max(
        0, (acceleratedStartProgress - segmentStart) * animation.referenceLastDashIndex
      );
      const endDashIndex = Math.max(
        startDashIndex,
        (boundaryDashProgress - segmentStart) * animation.referenceLastDashIndex
      );
      const normalTransitDuration = Math.max(0,
        getRouteLineRevealDelay(endDashIndex) - getRouteLineRevealDelay(startDashIndex)
      );
      transitDuration = normalTransitDuration / transitSpeedMultiplier;
    }

    const resumeProgress = getRouteAnimationDashProgressAtDistance(
      animation, distance, true
    );
    const pause = {
      distance,
      progress: getRouteAnimationScreenProgress(animation, distance),
      boundaryDashProgress,
      acceleratedStartProgress,
      transitSpeedMultiplier,
      resumeProgress,
      duration: Math.max(0, (Number(item.duration) || 0) - transitDuration),
      areaId: item.areaId
    };
    segmentStart = Math.max(segmentStart, resumeProgress);
    return pause;
  });
  refreshRouteAnimationTiming(animation);
};

// Firebase-модуль находится в отдельном script type="module" и не видит
// локальные функции обычного script. Публикуем узкий мост для расчёта
// момента появления жетонов и синхронного запуска обводки поселения.
window.getRouteMarkerAnimationDelay = getRouteMarkerAnimationDelay;

// Запускаем появление жетона только после того, как Leaflet добавил его в DOM.
// Это надёжнее CSS animation-delay, назначаемого уже созданному SVG-маркеру
// на мобильных браузерах. Отрицательная задержка сохраняет общую синхронизацию.
function animateRouteToken(marker, delay, innerSelector = null) {
  if (!marker || delay === null || !Number.isFinite(Number(delay))) return;
  const duration = routeRevealFadeDuration;
  const effectiveDelay = Number(delay);
  if (effectiveDelay <= -duration) return;
  const root = typeof marker.getElement === "function" ? marker.getElement() : null;
  if (!root) return;
  const target = innerSelector ? root.querySelector(innerSelector) : root;
  if (!target || typeof target.animate !== "function") return;
  target.animate(
    [{ opacity: 0 }, { opacity: 1 }],
    { duration, delay: effectiveDelay, easing: "ease-out", fill: "both" }
  );
}


// Определяем, используется ли ПК с мышью
const hasMouse = window.matchMedia(
  "(hover: hover) and (pointer: fine)"
).matches;

// =====================================
// ПАНЕЛЬ УПРАВЛЕНИЯ
// =====================================

function isCompactRoutePanelLandscape() {
  return window.matchMedia("(max-height: 600px) and (orientation: landscape) and (pointer: coarse)").matches;
}

function syncRoutePanelOrientation() {
  if (!routePanel || routePanel.style.display === "none") return;
  routePanel.style.display = "grid";
}

// Перестраиваем уже открытую панель при повороте телефона и изменении viewport.
window.addEventListener("resize", syncRoutePanelOrientation, { passive: true });
window.addEventListener("orientationchange", syncRoutePanelOrientation, { passive: true });
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncRoutePanelOrientation, { passive: true });
}

function createRouteLaunchPanel() {
  if (routeLaunchPanel) return;

  const style = document.createElement("style");
  style.textContent = `
    #party-route-launch-panel {
      display: none;
      position: fixed;
      bottom: 18px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 3001;
      width: 306px;
      max-width: calc(100vw - 24px);
      padding: 10px 12px;
      box-sizing: border-box;
      background: #211b16;
      color: #eee2c8;
      border: 2px solid #d6b46a;
      border-radius: 10px;
      box-shadow: 0 4px 18px #000b;
      font-family: Georgia, serif;
    }
    #party-route-launch-panel .launch-heading {
      text-align: center;
      font-size: 15px;
      margin: 0 0 9px;
    }
    #party-route-launch-panel .launch-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    /* Шкала безопасности стоит между шестерёнкой и кнопкой лагеря. */
    #party-route-launch-panel .camp-safety {
      width: 22px;
      height: 70px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      gap: 1px;
      flex: 0 0 22px;
    }
    #party-route-launch-panel button svg {
      display: block;
      width: 24px;
      height: 24px;
      margin: auto;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    #party-route-launch-panel .camp-safety svg {
      flex: 0 0 13px;
      width: 13px;
      height: 13px;
      fill: none;
      stroke: #d8c8a8;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    #party-route-launch-panel .camp-safety[data-safety="unsafe"] svg:last-child { stroke: #cf625b; }
    #party-route-launch-panel .camp-safety[data-safety="safe"] svg:first-child { stroke: #e2bd4f; }
    #party-route-launch-panel .camp-safety input {
      width: 12px;
      height: 42px;
      flex: 0 0 42px;
      margin: 0;
      padding: 0;
      cursor: pointer;
      writing-mode: vertical-lr;
      direction: rtl;
    }
    #party-route-launch-panel .camp-safety input {
      --safety-color: #b4514b;
      accent-color: var(--safety-color);
      appearance: none;
      -webkit-appearance: none;
      background: transparent;
    }
    #party-route-launch-panel .camp-safety[data-safety="safe"] input { --safety-color: #e2bd4f; }
    #party-route-launch-panel .camp-safety input::-webkit-slider-runnable-track {
      width: 4px; background: var(--safety-color); border-radius: 4px;
    }
    #party-route-launch-panel .camp-safety input::-webkit-slider-thumb {
      -webkit-appearance: none; width: 12px; height: 12px; margin-left: -4px;
      border: 1px solid #211b16; border-radius: 50%; background: var(--safety-color);
    }
    #party-route-launch-panel .camp-safety input::-moz-range-track {
      width: 4px; background: var(--safety-color); border-radius: 4px;
    }
    #party-route-launch-panel .camp-safety input::-moz-range-thumb {
      width: 10px; height: 10px; border: 1px solid #211b16;
      border-radius: 50%; background: var(--safety-color);
    }
    #party-route-launch-panel #route-party-short-rest svg { fill: currentColor; stroke: none; }
    #party-route-launch-panel .launch-actions > button { flex: 0 0 44px; width: 44px; }
    #party-route-launch-panel button {
      width: 48px;
      height: 42px;
      padding: 0;
      border: 1px solid #756044;
      border-radius: 6px;
      color: #eee2c8;
      background: #393027;
      font-family: Georgia, serif;
      font-size: 23px;
      line-height: 1;
      cursor: pointer;
      box-shadow: inset 0 1px 0 #ffffff12;
    }
    #party-route-launch-panel button.active {
      background: #6a512b;
      border-color: #e0bd70;
      box-shadow: inset 0 0 0 1px #e0bd7055, 0 0 7px #d6b46a55;
    }
    #party-route-launch-panel button:disabled {
      opacity: .42;
      cursor: not-allowed;
      filter: grayscale(.65);
      box-shadow: none;
    }
    /* Выбранная кнопка остаётся визуально яркой, даже если её действие
       сейчас недоступно (например, «Пауза» при уже поставленной паузе). */
    #party-route-launch-panel button:disabled.active {
      opacity: 1;
      cursor: default;
      filter: none;
      box-shadow: inset 0 0 0 1px #e0bd7055, 0 0 7px #d6b46a55;
    }
    #party-route-launch-panel button:focus-visible {
      outline: 2px solid #f0d28c;
      outline-offset: 2px;
    }
    @media (max-width: 480px) {
      #party-route-launch-panel { bottom: 12px; width: 306px; padding: 8px 8px; }
      #party-route-launch-panel button { width: 42px; height: 39px; }
      #party-route-launch-panel .launch-actions { gap: 4px; }
      #party-route-launch-panel .launch-actions > button { flex-basis: 42px; width: 42px; }
      #party-route-launch-panel .camp-safety { width: 22px; flex-basis: 22px; height: 65px; }
      #party-route-launch-panel .camp-safety svg { flex-basis: 12px; width: 12px; height: 12px; }
      #party-route-launch-panel .camp-safety input { width: 12px; height: 39px; flex-basis: 39px; }
    }
    /* В горизонтальном расположении даём кнопкам немного больше ширины,
       не меняя их размеры и промежутки: иконки остаются внутри рамки. */
    @media screen and (orientation: landscape) {
      #party-route-launch-panel { width: 340px; }
    }
    /* В альбомной ориентации телефона панель отряда компактнее, как и редактор маршрута. */
    @media screen and (max-height: 600px) and (orientation: landscape) and (pointer: coarse) {
      #party-route-launch-panel {
        transform: translateX(-50%) scale(0.60);
        transform-origin: center bottom;
        bottom: max(6px, env(safe-area-inset-bottom));
      }
    }
  `;
  document.head.appendChild(style);

  routeLaunchPanel = document.createElement("div");
  routeLaunchPanel.id = "party-route-launch-panel";
  routeLaunchPanel.innerHTML = `
    <div class="launch-heading">Отряд в пути</div>
    <div class="launch-actions">
      <button type="button" id="route-party-pause" class="active" aria-label="Пауза" aria-pressed="true">Ⅱ</button>
      <button type="button" id="route-party-play" aria-label="Воспроизвести движение отряда" aria-pressed="false">▶</button>
      <button type="button" id="route-party-edit" aria-label="Редактировать маршрут">⚙</button>
      <div class="camp-safety" id="route-party-camp-safety" data-safety="unsafe">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.8 20 6v5.2c0 5.1-3.3 8.3-8 10-4.7-1.7-8-4.9-8-10V6l8-3.2Z"/><path d="m8.2 12.1 2.5 2.5 5.2-5.3"/></svg>
        <input type="range" id="route-party-camp-safety-slider" min="0" max="1" step="1" value="0" aria-label="Безопасность лагеря" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.2c-4.8 0-8.2 3.7-8.2 8.3v3.2l2.2 2.1v2.1h12v-2.1l2.2-2.1v-3.2c0-4.6-3.4-8.3-8.2-8.3Z"/><path d="M8.2 10.2h.01M15.8 10.2h.01M8.5 14.2l1.6-1 1.9 1 1.9-1 1.6 1M9 18.9v2h6v-2"/></svg>
      </div>
      <button type="button" id="route-party-camp" aria-label="Разбить лагерь и отдохнуть 8 часов" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 19 12 5l9 14H3Z"/><path d="m10 19 2-6 2 6"/></svg>
      </button>
      <button type="button" id="route-party-short-rest" aria-label="Короткий отдых" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M11.9 18.8c-3.8 0-6.4-2.6-6.4-6.1 0-2.2 1-4.1 2.5-6.1-.1 2.1.4 3.2 1.3 3.4-.2-2.1.5-3.9 1.8-5.8 1.1-1.6 1.5-3.3 1.1-5.3 2.2 2.4 2.7 4.5 2.1 6.5 1.2-.8 1.9-2.1 2.1-3.7 2.2 2.5 3.2 5.1 3.2 7.8 0 5.4-3.1 9.3-7.7 9.3Z"/>
          <path d="M5.1 15.2C2.9 14 2 11.9 2.5 9.6c.3-1.4 1.1-2.7 2.3-4-.2 1.9.4 3.1 1.4 3.6-.4 2.1-.7 4.1-1.1 6Z"/>
          <path d="M18.1 15.1c2.5-1.2 3.7-3.2 3.4-5.7-.2-1.3-.8-2.6-1.8-3.9.1 1.9-.5 3.1-1.6 3.7.5 2 .5 4 .0 5.9Z"/>
          <path d="M3.2 20.1 19.7 17.4c.8-.1 1.4.4 1.5 1.1.1.7-.4 1.3-1.1 1.4L3.6 22.6c-.8.1-1.4-.4-1.5-1.1-.1-.7.4-1.3 1.1-1.4Z"/>
          <path d="m5.1 17.6 14.7 3.1c.7.2 1.1.9.9 1.6-.2.7-.9 1.1-1.6.9L4.4 20.1c-.7-.2-1.1-.9-.9-1.6.2-.7.9-1.1 1.6-.9Z"/>
        </svg>
      </button>
      <button type="button" id="route-party-elapsed-time" aria-label="Указать, сколько времени прошло" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 3h12M6 21h12M7 3c0 4 2 5.4 5 9-3 3.6-5 5-5 9M17 3c0 4-2 5.4-5 9 3 3.6 5 5 5 9"/>
          <path d="M8.5 5.5h7M8.5 18.5h7M9 6l3 4 3-4M9 18l3-4 3 4"/>
        </svg>
      </button>
    </div>
  `;
  document.body.appendChild(routeLaunchPanel);

  const pauseButton = routeLaunchPanel.querySelector("#route-party-pause");
  const playButton = routeLaunchPanel.querySelector("#route-party-play");
  const editButton = routeLaunchPanel.querySelector("#route-party-edit");
  const campButton = routeLaunchPanel.querySelector("#route-party-camp");
  const campSafetySlider = routeLaunchPanel.querySelector("#route-party-camp-safety-slider");
  const campSafetyControl = routeLaunchPanel.querySelector("#route-party-camp-safety");
  if (campSafetySlider && campSafetyControl) {
    const updateCampSafetyLabel = function() {
      const safe = campSafetySlider.value === "1";
      campSafetyControl.dataset.safety = safe ? "safe" : "unsafe";
      campSafetySlider.setAttribute("aria-label", safe
        ? "Безопасное место: шанс нападения 5%"
        : "Небезопасное место: шанс нападения 25%");
      campSafetyControl.title = safe
        ? "Безопасное место — шанс нападения 5%"
        : "Небезопасное место — шанс нападения 25%";
    };
    window.applyCampSafetyMode = function(mode) {
      campSafetySlider.value = mode === "safe" ? "1" : "0";
      updateCampSafetyLabel();
    };
    campSafetySlider.addEventListener("input", function() {
      updateCampSafetyLabel();
      if (typeof window.publishCampSafetyMode === "function") {
        window.publishCampSafetyMode(campSafetySlider.value === "1" ? "safe" : "unsafe")
          .catch(error => console.error("Не удалось синхронизировать безопасность лагеря:", error));
      }
    });
    updateCampSafetyLabel();
    if (window.pendingSharedCampSafety) {
      window.applyCampSafetyMode(window.pendingSharedCampSafety);
      window.pendingSharedCampSafety = null;
    }
  }
  if (campButton) {
    campButton.addEventListener("click", function() {
      if (campButton.disabled) return;
      requestPartyActionConfirmation("camp");
    });
  }
  const shortRestButton = routeLaunchPanel.querySelector("#route-party-short-rest");
  if (shortRestButton) {
    shortRestButton.addEventListener("click", function() {
      if (shortRestButton.disabled) return;
      requestPartyActionConfirmation("fire");
    });
  }
  const elapsedTimeButton = routeLaunchPanel.querySelector("#route-party-elapsed-time");
  if (elapsedTimeButton) {
    elapsedTimeButton.addEventListener("click", function() {
      if (elapsedTimeButton.disabled) return;
      requestPartyElapsedTime();
    });
  }
  syncRouteLaunchControls();

  pauseButton.addEventListener("click", async function() {
    const state = window.partyPlaybackState;
    if (!state || state.status !== "playing" || routeMarkerAnimations.length > 0) return;
    const distance = window.getPartyPlaybackDistance(state, window.getSynchronizedRouteNow());
    const pendingExitId = state.intermediateSettlementExitPendingId != null
      ? String(state.intermediateSettlementExitPendingId) : null;
    const pendingExitDistance = Number(state.intermediateSettlementExitDistance);
    const hasPendingExit = Boolean(pendingExitId && Number.isFinite(pendingExitDistance) &&
      distance < pendingExitDistance - 0.001);
    if (pendingExitId && Number.isFinite(pendingExitDistance) && !hasPendingExit &&
        typeof window.clearRouteDestinationSettlementTrace === "function") {
      window.clearRouteDestinationSettlementTrace(pendingExitId);
    }
    const pausedState = {
      ...state,
      status: "paused",
      startDistance: distance,
      startedAt: null,
      campRequired: false,
      intermediateSettlementReached: false,
      intermediateSettlementId: null,
      intermediateSettlementExitPendingId: hasPendingExit ? pendingExitId : null,
      intermediateSettlementExitDistance: hasPendingExit ? pendingExitDistance : null,
      worldTimeHours: window.getPartyGameTimeHours(state),
      travelElapsedHours: window.getPartyTravelElapsedHours(state),
      restResetDistances: routeRestResetDistances.slice()
    };
    window.partyPlaybackState = pausedState;
    if (typeof window.applyPartyPlaybackState === "function") window.applyPartyPlaybackState(pausedState);
    try {
      await window.publishPartyPlaybackState({
        status: "paused",
        startDistance: distance,
        startedAt: null,
        routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
        campRequired: false,
        intermediateSettlementReached: false,
        intermediateSettlementId: null,
        intermediateSettlementExitPendingId: hasPendingExit ? pendingExitId : null,
        intermediateSettlementExitDistance: hasPendingExit ? pendingExitDistance : null,
        campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
        worldTimeHours: window.getPartyGameTimeHours(state),
        travelElapsedHours: window.getPartyTravelElapsedHours(state),
        restResetDistances: routeRestResetDistances.slice()
      });
    } catch (error) {
      console.error("Не удалось приостановить движение отряда:", error);
    }
  });
  playButton.addEventListener("click", async function() {
    if (routeMarkerAnimations.length > 0 || !Array.isArray(routePoints) || routePoints.length < 2) return;
    const current = window.partyPlaybackState;
    if (current && (current.campRequired||current.campEncounter||current.travelEvent)) return;
    let distance = current ? window.getPartyPlaybackDistance(current, window.getSynchronizedRouteNow()) : 0;
    const total = getRouteTravelLength(routePoints);
    let resumedFromIntermediate = null;
    const transitIntervals = getRouteSettlementTransitIntervals(routePoints);
    const pausedCityId = current && current.intermediateSettlementReached &&
      current.intermediateSettlementId != null
        ? String(current.intermediateSettlementId) : null;
    const pausedCityInterval = pausedCityId
      ? transitIntervals.find(interval => String(interval.settlementId || '') === pausedCityId)
      : null;
    const occupiedCityInterval = pausedCityInterval ||
      getIntermediateSettlementTransitAtDistance(distance, transitIntervals);
    if (occupiedCityInterval) {
      resumedFromIntermediate = {
        id: String(occupiedCityInterval.settlementId),
        exitDistance: Math.max(0, Number(occupiedCityInterval.end) || 0)
      };
      // Продолжаем с внешней выходной точки, а не ведём скрытый маркер
      // через весь город повторно.
      distance = resumedFromIntermediate.exitDistance;
      const exitPosition = getPartyPlaybackDisplayPosition(distance) ||
        getRoutePointAtDistance(routePoints, distance);
      if (exitPosition && partyMarker) window.setPartyMarkerPlaybackPosition(exitPosition);
      window.setPartyMarkerBearingForDistance(distance, false, false, true);
    }
    if (distance >= total - 0.001) return;
    try {
      await window.publishPartyPlaybackState({
        status: "playing",
        startDistance: distance,
        // Движение начинается сразу после нажатия Play: начальный разворот
        // уже запускается параллельно с анимацией раскрытия линии маршрута.
        startedAt: window.getSynchronizedRouteNow(),
        routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
        campRequired: false,
        intermediateSettlementReached: false,
        intermediateSettlementId: null,
        intermediateSettlementExitPendingId: resumedFromIntermediate ? resumedFromIntermediate.id : null,
        intermediateSettlementExitDistance: resumedFromIntermediate ? resumedFromIntermediate.exitDistance : null,
        campHoursElapsed: Math.max(0, Number(current && current.campHoursElapsed) || 0),
        worldTimeHours: window.getPartyGameTimeHours(current),
        travelElapsedHours: Math.max(0, Number(current && current.travelElapsedHours) || 0),
        restResetDistances: routeRestResetDistances.slice()
      });
      if (resumedFromIntermediate) setPartyMarkerVisible(true);
    } catch (error) {
      console.error("Не удалось запустить движение отряда:", error);
    }
  });
  if (window.partyPlaybackState) renderPartyPlaybackState(window.partyPlaybackState);
  editButton.addEventListener("click", function() {
    if (window.partyPlaybackState && window.partyPlaybackState.status === "playing") return;
    const pausedIntermediateCityId = window.partyPlaybackState &&
      window.partyPlaybackState.status === "paused" &&
      window.partyPlaybackState.intermediateSettlementReached &&
      window.partyPlaybackState.intermediateSettlementId != null
        ? String(window.partyPlaybackState.intermediateSettlementId) : null;
    const pausedTerminalCityId = !pausedIntermediateCityId &&
      isTerminalSettlementPaused(window.partyPlaybackState)
        ? String(window.routeDestinationCityId) : null;
    // Шестерёнка в конечном городе должна сохранять тот же снимок,
    // что и запуск редактора двойным кликом по жетону. Тогда отмена
    // восстановит занятый город, его обводку и скрытый маркер.
    // Если отряд только что прибыл в конечный город и оттуда уже начал
    // прокладывать следующий маршрут, исходный город больше не определяется
    // как конечный город ТЕКУЩЕГО маршрута. В этом случае сохраняем снимок,
    // созданный при клике по маркеру отряда, а не затираем его значением null.
    if (pausedTerminalCityId) {
      window.routeEditorOriginTerminalSnapshot = {
        cityId: pausedTerminalCityId,
        routePoints: Array.isArray(routePoints) ? routePoints.map(point => {
          const copy = L.latLng(Number(point.lat), Number(point.lng));
          return copyRoutePointMetadata(point, copy);
        }) : [],
        playbackState: window.partyPlaybackState ? { ...window.partyPlaybackState } : null,
        routeStartedAt: window.routePlaybackRouteStartedAt || null,
        destinationBoundaryPoint: window.routeDestinationBoundaryPoint
          ? L.latLng(window.routeDestinationBoundaryPoint.lat, window.routeDestinationBoundaryPoint.lng) : null,
        destinationApproachPoint: window.routeDestinationApproachPoint
          ? L.latLng(window.routeDestinationApproachPoint.lat, window.routeDestinationApproachPoint.lng) : null,
        intermediateCityIds: Array.isArray(window.routeIntermediateCityIds)
          ? window.routeIntermediateCityIds.slice() : []
      };
    }
    window.routeEditorOriginIntermediateSnapshot = pausedIntermediateCityId ? {
      cityId: pausedIntermediateCityId,
      routePoints: Array.isArray(routePoints) ? routePoints.map(point => {
        const copy = L.latLng(Number(point.lat), Number(point.lng));
        return copyRoutePointMetadata(point, copy);
      }) : [],
      playbackState: { ...window.partyPlaybackState },
      routeStartedAt: window.routePlaybackRouteStartedAt || null,
      destinationCityId: window.routeDestinationCityId || null,
      destinationBoundaryPoint: window.routeDestinationBoundaryPoint
        ? L.latLng(window.routeDestinationBoundaryPoint.lat, window.routeDestinationBoundaryPoint.lng) : null,
      destinationApproachPoint: window.routeDestinationApproachPoint
        ? L.latLng(window.routeDestinationApproachPoint.lat, window.routeDestinationApproachPoint.lng) : null,
      intermediateCityIds: Array.isArray(window.routeIntermediateCityIds)
        ? window.routeIntermediateCityIds.slice() : [],
      restResetDistances: routeRestResetDistances.slice(),
      forcedSegments: routeForcedSegments.map(segment => ({ ...segment })),
      forcedMarch: routeForcedMarch,
      forcedMarchStartDistance: routeForcedMarchStartDistance,
      forcedMarchStartUnits: routeForcedMarchStartUnits,
      forcedMarchEpochStartDistance: routeForcedMarchEpochStartDistance,
      forcedMarchPendingExit: routeForcedMarchPendingExit,
      pace: routePace,
      speedReduced: routeSpeedReduced,
      restElapsedCarryUnits: routeRestElapsedCarryUnits
    } : null;
    // Завершённые обводки сохраняются при входе в редактор.
    // Повторное подтверждение неизменённого маршрута оставляет контур статичным.

    // Запоминаем реальную точку завершённых штрихов до остановки таймера.
    // Полный маршрут при возврате в редактор по-прежнему отрисуется статично.
    pendingRouteResumeState = captureRouteRevealProgressForEditing();
    // Отдельно сохраняем положение отряда. Прогресс движения нельзя брать
    // из анимации раскрытия линии: это две независимые временные шкалы.
    pendingRoutePlaybackResumeDistance = window.partyPlaybackState
      ? window.getPartyPlaybackDistance(window.partyPlaybackState, window.getSynchronizedRouteNow())
      : 0;
    // Редактор открывается от текущего положения отряда, а не от исходного
    // старта путешествия: вся уже пройденная геометрия удаляется из редактора.
    const originalRouteLength = getRouteTravelLength(routePoints);
    const editOriginDistance = Math.max(0, Math.min(
      originalRouteLength, pendingRoutePlaybackResumeDistance
    ));
    // Снимок исходного конечного города нужен только пока отряд фактически
    // остаётся в нём. Если новый маршрут уже пройден хотя бы частично,
    // отмена редактирования должна оставить отряд в текущей точке маршрута,
    // а не откатывать его к городу, из которого он вышел.
    if (editOriginDistance > 0.001) {
      window.routeEditorOriginTerminalSnapshot = null;
    }
    if (editOriginDistance > 0.001) {
      // Убираем из нового укороченного маршрута все промежуточные города,
      // которые отряд уже полностью покинул. Иначе редактор восстановит их
      // статичные обводки из старого списка ID. Отдельная проверка старта
      // сохраняет прежнюю защиту для маршрутов, начавшихся внутри города.
      const routeOrigin = routePoints[0];
      const editOriginPosition = getPartyPlaybackPositionForDistance(editOriginDistance);
      const intermediateIds = (Array.isArray(window.routeIntermediateCityIds)
        ? window.routeIntermediateCityIds : []).map(String);
      const exitedByDistanceIds = getRouteSettlementTransitIntervals(routePoints)
        .filter(interval => interval.settlementId != null &&
          intermediateIds.includes(String(interval.settlementId)) &&
          Number(interval.end) <= editOriginDistance + 0.001)
        .map(interval => String(interval.settlementId));
      const departedStartCityIds = intermediateIds.filter(id => {
        const area = (window.settlementAreas || []).find(item => String(item.id) === id);
        if (!area || !Array.isArray(area.points) || area.points.length < 3 ||
            !routeOrigin || !editOriginPosition) return false;
        const routeStartedInside = pointInSettlement(routeOrigin, area.points);
        const markerStillInside = pointInSettlement(editOriginPosition, area.points);
        return routeStartedInside && !markerStillInside;
      });
      const departedCityIds = Array.from(new Set([
        ...exitedByDistanceIds,
        ...departedStartCityIds
      ]));

      // Стартовый город нового маршрута перестаёт быть текущей точкой
      // отряда сразу после фактического выхода из его границ. Не оставляем
      // его в routeStartSettlementId: кнопка «Вернуть» использует это поле
      // как основание повторно восстановить обводку стартового города.
      if (window.routeStartSettlementId != null &&
          departedCityIds.includes(String(window.routeStartSettlementId))) {
        window.routeStartSettlementId = null;
      }

      if (departedCityIds.length) {
        departedCityIds.forEach(id => {
          if (typeof window.clearRouteDestinationSettlementTrace === "function") {
            window.clearRouteDestinationSettlementTrace(id);
          }
        });
        const departedSet = new Set(departedCityIds);
        window.routeIntermediateCityIds = (window.routeIntermediateCityIds || [])
          .filter(id => !departedSet.has(String(id)));
      }

      routeRestElapsedCarryUnits = getRouteElapsedUnitsSinceLastRest(
        routePoints, editOriginDistance, routeRestElapsedCarryUnits
      );

      // До обрезки сохраняем уже пройденное время внутри каждого форсированного
      // участка. После переноса начала маршрута к маркеру оно становится
      // начальным накопленным временем нового локального участка.
      const adjustedForcedSegments = routeForcedSegments.map(segment => {
        const distances = getForcedSegmentDistances(segment);
        const elapsedBeforeMarker = editOriginDistance > distances.start
          ? getRouteTravelTimeUnitsBetweenDistances(
              routePoints,
              distances.start,
              Math.min(editOriginDistance, distances.end)
            )
          : 0;
        const markerInsideSegment = editOriginDistance >= distances.start - 0.001 &&
          editOriginDistance < distances.end - 0.001;
        return {
          start: Math.max(0, distances.start - editOriginDistance),
          end: distances.end - editOriginDistance,
          startUnits: markerInsideSegment
            ? routeRestElapsedCarryUnits
            : distances.startUnits + elapsedBeforeMarker,
          fixed: true
        };
      }).filter(segment => segment.end > 0.001);

      // Аналогично переносим накопленное время активного форсированного марша.
      if (routeForcedMarch && editOriginDistance > routeForcedMarchStartDistance) {
        routeForcedMarchStartUnits = routeRestElapsedCarryUnits;
      }

      routePoints = getRoutePointsBetweenDistances(
        routePoints, editOriginDistance, originalRouteLength
      );
      // В новой геометрии начало пути — сам отряд, поэтому его дистанция 0.
      pendingRoutePlaybackResumeDistance = 0;
      routeForcedMarchStartDistance = Math.max(0, routeForcedMarchStartDistance - editOriginDistance);
      routeForcedMarchEpochStartDistance = Math.max(0, routeForcedMarchEpochStartDistance - editOriginDistance);
      routeForcedSegments = adjustedForcedSegments;
      routeRestResetDistances = routeRestResetDistances
        .map(distance => distance - editOriginDistance)
        .filter(distance => distance > 0.001);
      lastConfirmedRoutePointSnapshot = routePoints.map((point, index) => ({
        lat: Number(point.lat), lng: Number(point.lng),
        segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
        settlementId: point._routeSettlementId || null,
        ...getRoutePointTravelSettingsSnapshot(point, index)
      }));
      // Пройденный участок уже не является частью редактируемого маршрута.
      pendingRouteResumeState = null;
    }
    // В редакторе текущая позиция отряда становится нулевой точкой новой
    // геометрии. Не оставляем старую абсолютную дистанцию в playback state:
    // zoomend и функции обрезки линии иначе применят её к уже укороченному
    // маршруту, из-за чего исчезают участки предпросмотра и скачет маркер.
    partyPlaybackDistance = window.partyPlaybackDistance = 0;
    if (window.partyPlaybackState) {
      window.partyPlaybackState = {
        ...window.partyPlaybackState,
        status: "paused",
        startDistance: 0,
        startedAt: null
      };
    }
    // Принудительный привал сохраняется, даже если маршрут редактируют.
    pendingRoutePlaybackResumeCampRequired = Boolean(
      window.partyPlaybackState && window.partyPlaybackState.campRequired
    );
    // Останавливаем раскрытие линии и удаляем её временные штрихи.
    // Повторная отрисовка без активных анимаций вернёт полный маршрут
    // в точности в статичном виде, пригодном для дальнейшего редактирования.
    stopRouteMarkerAnimation();
    if (typeof window.cancelPendingRouteSettlementTraces === "function") {
      window.cancelPendingRouteSettlementTraces();
    }
    if (typeof window.cancelActiveRouteSettlementAnimations === "function") {
      window.cancelActiveRouteSettlementAnimations();
    }
    window.routeAnimationPublished = false;
    window.routePendingConfirmation = false;
    window.routeMode = true;
    routeFinished = true;
    // После возврата из панели подтверждения конечный флажок/город остаётся
    // зафиксированной точкой. Карта не принимает новые точки маршрута, пока
    // игрок явно не нажмёт «Вернуть» или «Отменить».
    window.routeEditingConfirmedRoute = false;
    lastCursorPosition = null;
    map.doubleClickZoom.disable();

    routeLaunchPanel.style.display = "none";
    createRoutePanel();
    routePanel.style.display = "grid";
    updateRouteTravelSettingsControls();
    routePanel.querySelectorAll(".route-speed").forEach(button => {
      button.classList.toggle("active", button.dataset.pace === routePace);
    });
    const reducedButton = document.getElementById("route-reduced-speed");
    if (reducedButton) {
      reducedButton.classList.toggle("active", routeSpeedReduced);
      reducedButton.setAttribute("aria-pressed", routeSpeedReduced ? "true" : "false");
    }

    const forcedButton = document.getElementById("route-forced-march");
    if (forcedButton) {
      forcedButton.disabled = false;
      forcedButton.classList.toggle("active", routeForcedMarch);
      forcedButton.setAttribute("aria-pressed", routeForcedMarch ? "true" : "false");
    }
    refreshRouteIntermediateCityOutlines();
    updateRouteLine();
    // Маркер фиксируется на начале новой геометрии ещё до подтверждения.
    if (partyMarker && routePoints.length >= 2) {
      partyMarker.setLatLng(routePoints[0]);
      window.setPartyMarkerPlaybackPosition(routePoints[0]);
    }
    if (window.routeDestinationCityId && window.showSettlementOutline) {
      const destinationArea = (window.settlementAreas || []).find(area =>
        String(area.id) === String(window.routeDestinationCityId)
      );
      if (destinationArea) window.showSettlementOutline(destinationArea, 1);
    }
    // При возврате в редактор маршрут перерисовывается заново.
    // Повторно накладываем маски всех промежуточных городов: иначе
    // сохранённые транзитные сегменты могут стать видимыми внутри кисти,
    // особенно когда конечная точка маршрута совпадает с городом.
    if (window.hideRouteDashesInsideSettlement) {
      const intermediateIds = Array.isArray(window.routeIntermediateCityIds)
        ? window.routeIntermediateCityIds : [];
      intermediateIds.forEach(id => {
        const area = (window.settlementAreas || []).find(item => String(item.id) === String(id));
        if (area) window.hideRouteDashesInsideSettlement(area, true);
      });
    }
  });
}

function createRoutePanel() {
  if (routePanel) return;

  const style = document.createElement("style");

  style.textContent = `
    /* Панель путешествия: единая компактная компоновка, действия возвращены вниз. */
    #party-route-panel {
      display: none;
      position: fixed;
      left: 50%;
      bottom: max(12px, env(safe-area-inset-bottom));
      transform: translateX(-50%);
      z-index: 3000;
      width: min(790px, calc(100vw - 24px));
      max-width: calc(100vw - 24px);
      box-sizing: border-box;
      padding: 8px 10px 9px;
      display: none;
      grid-template-columns: minmax(145px, 1fr) minmax(180px, 1.15fr) repeat(3, 54px);
      grid-template-rows: auto 54px 34px;
      column-gap: 8px;
      row-gap: 7px;
      align-items: stretch;
      background: linear-gradient(145deg, rgba(53,47,40,.98), rgba(27,26,25,.99) 48%, rgba(15,16,17,.99));
      color: #d4c6a9;
      border: 1px solid rgba(164,132,91,.78);
      border-radius: 6px;
      box-shadow: 0 12px 30px rgba(0,0,0,.68), 0 2px 8px rgba(0,0,0,.5), inset 0 1px 0 rgba(218,195,157,.12), inset 0 0 0 2px rgba(0,0,0,.28);
      font-family: Georgia, "Times New Roman", serif;
    }
    #party-route-panel .route-heading {
      grid-column: 1 / -1;
      grid-row: 1;
      margin: 0;
      padding: 0 0 5px;
      border-bottom: 1px solid rgba(164,132,91,.38);
      color: #e2c58f;
      text-align: center;
      font-size: 13px;
      line-height: 1.15;
      letter-spacing: .025em;
      text-shadow: 0 1px 2px rgba(0,0,0,.8);
    }
    #party-route-panel button { cursor: pointer; font-family: inherit; }

    /* Темпы: три равные кнопки, выровненные по высоте с переключателями и статистикой. */
    #party-route-panel .route-speeds {
      grid-column: 1;
      grid-row: 2;
      display: flex;
      justify-content: stretch;
      align-items: stretch;
      gap: 5px;
      min-width: 0;
      height: 54px;
      margin: 0;
      padding: 0;
    }
    #party-route-panel .route-speed {
      flex: 1 1 0;
      width: auto;
      min-width: 0;
      height: 100%;
      box-sizing: border-box;
      padding: 3px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #eee2c8;
      background: linear-gradient(145deg, #302820, #1d1a16);
      border: 1px solid #756044;
      border-radius: 5px;
      transition: background .16s ease, border-color .16s ease, box-shadow .16s ease;
    }
    #party-route-panel .route-speed-image {
      display: block;
      width: 43px;
      height: 43px;
      max-width: 100%;
      flex: 0 1 43px;
      object-fit: contain;
      margin: 0;
      transform: translateY(1px);
      pointer-events: none;
    }
    #party-route-panel .route-speed.active {
      background: linear-gradient(145deg, #72572e, #40301e);
      border-color: #e6c77d;
      box-shadow: inset 0 0 0 1px rgba(230,199,125,.3), 0 0 8px rgba(214,180,106,.2);
    }

    /* Переключатели занимают две половины высоты ряда; тумблеры ближе к тексту. */
    #party-route-panel .route-reduced-speed,
    #party-route-panel .route-forced-march {
      grid-column: 2;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 2px;
      width: 100%;
      min-width: 0;
      height: 25px;
      box-sizing: border-box;
      margin: 0;
      padding: 3px 5px;
      color: #d9cbb0 !important;
      background: linear-gradient(180deg, #29251f, #1d1b18) !important;
      border: 1px solid rgba(128,103,70,.72) !important;
      border-radius: 4px;
      font-family: inherit;
      font-size: 11px;
      line-height: 1.1;
      text-align: left;
      transition: background .16s ease, border-color .16s ease, box-shadow .16s ease;
    }
    #party-route-panel .route-reduced-speed { grid-row: 2; align-self: start; }
    #party-route-panel .route-forced-march { grid-row: 2; align-self: end; }
    #party-route-panel .route-reduced-speed span:first-child,
    #party-route-panel .route-forced-march span:first-child {
      flex: 0 1 auto;
      min-width: 0;
      white-space: nowrap;
    }
    #party-route-panel .route-reduced-speed.active {
      color: #f0dfb8 !important;
      background: linear-gradient(180deg, #59472c, #382d1e) !important;
      border-color: #c0a06a !important;
      box-shadow: inset 0 0 0 1px rgba(192,160,106,.16);
    }
    #party-route-panel .route-forced-march.active {
      color: #f4d5c7 !important;
      background: linear-gradient(180deg, #603b30, #38251f) !important;
      border-color: #d58b70 !important;
      box-shadow: inset 0 0 0 1px rgba(213,139,112,.18);
    }
    #party-route-panel .route-toggle {
      position: relative;
      display: inline-block;
      width: 25px;
      height: 14px;
      flex: 0 0 25px;
      box-sizing: border-box;
      background: #171512;
      border: 1px solid #806746;
      border-radius: 20px;
      transition: background .18s ease, border-color .18s ease;
    }
    #party-route-panel .route-toggle::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 8px;
      height: 8px;
      background: #b9a98c;
      border-radius: 50%;
      transition: transform .18s ease, background .18s ease;
    }
    #party-route-panel .route-reduced-speed.active .route-toggle {
      background: #72572e;
      border-color: #c0a06a;
    }
    #party-route-panel .route-reduced-speed.active .route-toggle::after {
      transform: translateX(10px);
      background: #e2c58f;
    }
    #party-route-panel .route-forced-march.active .route-toggle {
      background: #744332;
      border-color: #d58b70;
    }
    #party-route-panel .route-forced-march.active .route-toggle::after {
      transform: translateX(10px);
      background: #e4a58a;
    }

    /* Три карточки статистики квадратные, без растягивания по горизонтали. */
    #party-route-panel .route-info {
      grid-column: 3 / 6;
      grid-row: 2;
      display: grid;
      grid-template-columns: repeat(3, 54px);
      gap: 5px;
      min-width: 0;
      height: 54px;
      margin: 0;
      color: #cbbd9f;
      font-size: 9px;
      line-height: 1.15;
    }
    #party-route-panel .route-stat {
      width: 54px;
      height: 54px;
      min-width: 0;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 4px 2px;
      text-align: center;
      background: linear-gradient(180deg, rgba(65,54,41,.76), rgba(30,27,23,.82));
      border: 1px solid rgba(128,103,70,.55);
      border-radius: 4px;
    }
    #party-route-panel .route-stat-label {
      display: block;
      margin-bottom: 4px;
      color: #a99570;
      font-size: 8px;
      line-height: 1;
      letter-spacing: .025em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    #party-route-panel .route-stat-value {
      display: block;
      color: #ead9b5;
      font-size: 12px;
      line-height: 1.05;
      font-weight: 700;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    /* Действия — отдельный нижний ряд, как в предыдущей компоновке. */
    #party-route-panel .route-actions {
      grid-column: 1 / -1;
      grid-row: 3;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
      min-width: 0;
      height: 34px;
      margin: 0;
    }
    #party-route-panel .route-action {
      min-width: 0;
      min-height: 0;
      width: 100%;
      height: 34px;
      padding: 4px 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid;
      border-radius: 4px;
      color: #e4d5b8;
      font-family: inherit;
      font-size: 11px;
      line-height: 1;
      white-space: nowrap;
      transition: background .16s ease, border-color .16s ease, box-shadow .16s ease;
    }
    #party-route-panel .route-undo {
      color: #e4d5b8 !important;
      background: linear-gradient(180deg, #514332, #30271e) !important;
      border-color: #92764e !important;
    }
    #party-route-panel .route-confirm {
      color: #e5eddc !important;
      background: linear-gradient(180deg, #536044, #303a29) !important;
      border-color: #84956a !important;
    }
    #party-route-panel .route-cancel {
      color: #f0d7cb !important;
      background: linear-gradient(180deg, #654035, #3b2822) !important;
      border-color: #a16d58 !important;
    }
    #party-route-panel .route-undo:hover:not(:disabled) {
      background: linear-gradient(180deg, #695438, #3c3022) !important;
      border-color: #c0a06a !important;
    }
    #party-route-panel .route-confirm:hover:not(:disabled) {
      background: linear-gradient(180deg, #687b52, #3e5035) !important;
      border-color: #a8bd88 !important;
      box-shadow: 0 0 8px rgba(132,149,106,.22) !important;
    }
    #party-route-panel .route-cancel:hover:not(:disabled) {
      background: linear-gradient(180deg, #7a4b3d, #4b3029) !important;
      border-color: #c18a72 !important;
      box-shadow: 0 0 8px rgba(161,109,88,.2) !important;
    }
    #party-route-panel button:disabled { opacity: .42; cursor: not-allowed; }
    #party-route-panel button:focus-visible { outline: 1px solid #d6b77d; outline-offset: 2px; }

    /* На телефоне та же схема: квадратная статистика и нижняя строка действий. */
    @media (max-width: 600px) {
      #party-route-panel {
        width: calc(100vw - 12px);
        max-width: calc(100vw - 12px);
        bottom: max(6px, env(safe-area-inset-bottom));
        padding: 5px 6px 6px;
        grid-template-columns: minmax(75px, .9fr) minmax(105px, 1.2fr) repeat(3, 42px);
        grid-template-rows: auto 42px 30px;
        column-gap: 4px;
        row-gap: 4px;
      }
      #party-route-panel .route-heading { font-size: 11px; padding-bottom: 3px; }
      #party-route-panel .route-speeds { gap: 2px; height: 42px; }
      #party-route-panel .route-speed { height: 42px; padding: 1px; border-radius: 3px; }
      #party-route-panel .route-speed-image { width: 34px; height: 34px; flex-basis: 34px; }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march {
        height: 20px;
        padding: 2px 3px;
        gap: 1px;
        font-size: clamp(6px, 1.8vw, 9px);
        line-height: 1.05;
      }
      #party-route-panel .route-reduced-speed span:first-child,
      #party-route-panel .route-forced-march span:first-child { white-space: nowrap; }
      #party-route-panel .route-toggle { width: 18px; height: 11px; flex-basis: 18px; }
      #party-route-panel .route-toggle::after { width: 7px; height: 7px; top: 1px; left: 1px; }
      #party-route-panel .route-reduced-speed.active .route-toggle::after,
      #party-route-panel .route-forced-march.active .route-toggle::after { transform: translateX(7px); }
      #party-route-panel .route-info { grid-template-columns: repeat(3, 42px); gap: 3px; height: 42px; }
      #party-route-panel .route-stat { width: 42px; height: 42px; padding: 2px 1px; }
      #party-route-panel .route-stat-label { font-size: 6px; margin-bottom: 3px; letter-spacing: 0; }
      #party-route-panel .route-stat-value { font-size: 9px; }
      #party-route-panel .route-actions { height: 30px; gap: 4px; }
      #party-route-panel .route-action { height: 30px; padding: 3px 4px; font-size: 10px; }
    }

    @media (max-width: 380px) {
      #party-route-panel {
        grid-template-columns: minmax(66px, .9fr) minmax(90px, 1.2fr) repeat(3, 36px);
        grid-template-rows: auto 36px 28px;
        column-gap: 3px;
        padding-left: 4px;
        padding-right: 4px;
      }
      #party-route-panel .route-speeds,
      #party-route-panel .route-speed { height: 36px; }
      #party-route-panel .route-speed-image { width: 29px; height: 29px; flex-basis: 29px; }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march { height: 17px; font-size: 6px; padding: 1px 2px; }
      #party-route-panel .route-toggle { width: 15px; height: 10px; flex-basis: 15px; }
      #party-route-panel .route-toggle::after { width: 6px; height: 6px; }
      #party-route-panel .route-reduced-speed.active .route-toggle::after,
      #party-route-panel .route-forced-march.active .route-toggle::after { transform: translateX(5px); }
      #party-route-panel .route-info { grid-template-columns: repeat(3, 36px); height: 36px; gap: 2px; }
      #party-route-panel .route-stat { width: 36px; height: 36px; }
      #party-route-panel .route-stat-label { font-size: 5px; margin-bottom: 2px; }
      #party-route-panel .route-stat-value { font-size: 8px; }
      #party-route-panel .route-actions { height: 28px; gap: 3px; }
      #party-route-panel .route-action { height: 28px; font-size: 9px; padding: 2px; }
    }

    /* Постоянные эффекты линий и маркеров маршрута — без изменений. */
    .leaflet-overlay-pane .route-line-raised { filter: drop-shadow(0px 1px 0px rgba(0,0,0,.65)) !important; }
    .leaflet-overlay-pane .route-speed-tick { filter: drop-shadow(0px 0px 1px rgba(238,211,158,.9)) !important; }
    .leaflet-route-rest-pane, .leaflet-route-rest-pane svg { overflow: visible !important; }
    .leaflet-route-rest-pane .route-rest-raised,
    .leaflet-route-rest-pane path.route-rest-raised,
    path.route-rest-raised {
      filter: drop-shadow(1px 2px 2px rgba(0,0,0,.82)) drop-shadow(0px 0px 1px rgba(0,0,0,.65)) !important;
    }
    .leaflet-marker-icon.route-march-boundary,
    .leaflet-marker-icon.route-exhaustion-mark,
    .leaflet-marker-icon.route-end-flag {
      filter: drop-shadow(1px 2px 3px rgba(0,0,0,.82)) !important;
    }

    /* v19 desktop refinement: three equal columns and restrained fantasy typography. */
    @media (min-width: 601px) {
      #party-route-panel {
        width: max-content !important;
        grid-template-columns: 198px 198px 198px !important;
        column-gap: 8px !important;
      }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march {
        width: 100% !important;
        max-width: 100% !important;
        gap: 18px !important;
        padding-left: 10px !important;
        padding-right: 10px !important;
        font-size: 12px !important;
        letter-spacing: .01em !important;
      }
      #party-route-panel .route-reduced-speed .route-toggle,
      #party-route-panel .route-forced-march .route-toggle {
        margin-left: auto !important;
      }
      #party-route-panel .route-info {
        width: 198px !important;
        grid-template-columns: repeat(3, 62px) !important;
        justify-content: center !important;
      }
      #party-route-panel .route-actions {
        width: 100% !important;
        grid-template-columns: repeat(3, 198px) !important;
        column-gap: 8px !important;
      }
      #party-route-panel .route-action {
        width: 100% !important;
        font-size: 13px !important;
        font-weight: 400 !important;
        letter-spacing: .015em !important;
      }
      #party-route-panel .route-stat-label {
        letter-spacing: .04em !important;
      }
      #party-route-panel .route-stat-value {
        font-size: 12px !important;
        font-weight: 400 !important;
      }
    }

    /* v22: restore the original panel typography used by the heading. */
    #party-route-panel,
    #party-route-panel button,
    #party-route-panel .route-stat-label,
    #party-route-panel .route-stat-value {
      font-family: Georgia, "Times New Roman", serif !important;
      font-synthesis: none !important;
    }
    #party-route-panel .route-heading {
      font-family: Georgia, "Times New Roman", serif !important;
    }

    /* v23: enlarge pace artwork close to the button edges, retaining a 2px inset for the glow. */
    #party-route-panel .route-speed-image {
      width: 58px !important;
      height: 58px !important;
      flex-basis: 58px !important;
    }
    @media (max-width: 600px) {
      #party-route-panel .route-speed-image {
        width: 38px !important;
        height: 38px !important;
        flex-basis: 38px !important;
      }
    }
    @media (max-width: 380px) {
      #party-route-panel .route-speed-image {
        width: 32px !important;
        height: 32px !important;
        flex-basis: 32px !important;
      }
    }

    /* v24: proportionally scale the complete route panel on phones, preserving its layout. */
    @media (max-width: 600px) {
      #party-route-panel {
        transform: translateX(-50%) scale(.90) !important;
        transform-origin: center bottom !important;
      }
    }
    @media (max-width: 380px) {
      #party-route-panel {
        transform: translateX(-50%) scale(.86) !important;
        transform-origin: center bottom !important;
      }
    }

    /* v25: в альбомной ориентации телефона панель маршрута сопоставима по
       высоте с панелью «Отряд в пути» и занимает меньше места по ширине. */
    @media screen and (max-height: 600px) and (max-width: 900px) and (orientation: landscape) and (pointer: coarse) {
      #party-route-panel {
        width: min(340px, calc(100vw - 16px)) !important;
        max-width: min(340px, calc(100vw - 16px)) !important;
        padding: 4px !important;
        grid-template-columns: minmax(58px, .9fr) minmax(78px, 1.2fr) repeat(3, 32px) !important;
        grid-template-rows: auto 34px 22px !important;
        column-gap: 3px !important; row-gap: 3px !important;
        bottom: max(6px, env(safe-area-inset-bottom)) !important;
        transform: translateX(-50%) scale(.60) !important;
        transform-origin: center bottom !important;
      }
      #party-route-panel .route-heading { font-size: 9px !important; padding-bottom: 2px !important; }
      #party-route-panel .route-speeds, #party-route-panel .route-speed { height: 34px !important; }
      #party-route-panel .route-speeds { gap: 2px !important; }
      #party-route-panel .route-speed { padding: 1px !important; }
      #party-route-panel .route-speed-image { width: 29px !important; height: 29px !important; flex-basis: 29px !important; }
      #party-route-panel .route-reduced-speed, #party-route-panel .route-forced-march {
        height: 16px !important; padding: 1px 2px !important; gap: 5px !important;
        font-size: 7px !important; line-height: 1 !important;
      }
      #party-route-panel .route-toggle { width: 14px !important; height: 9px !important; flex-basis: 14px !important; }
      #party-route-panel .route-toggle::after { width: 5px !important; height: 5px !important; top: 1px !important; left: 1px !important; }
      #party-route-panel .route-reduced-speed.active .route-toggle::after,
      #party-route-panel .route-forced-march.active .route-toggle::after { transform: translateX(5px) !important; }
      #party-route-panel .route-info { grid-template-columns: repeat(3, 32px) !important; gap: 2px !important; height: 34px !important; }
      #party-route-panel .route-stat { width: 32px !important; height: 32px !important; padding: 1px !important; }
      #party-route-panel .route-stat-label { font-size: 5px !important; margin-bottom: 2px !important; }
      #party-route-panel .route-stat-value { font-size: 8px !important; }
      #party-route-panel .route-actions { height: 22px !important; gap: 3px !important; }
      #party-route-panel .route-action { height: 22px !important; padding: 2px !important; font-size: 8px !important; }

      /* v26: переопределяем размеры ПК-колонок в альбомной ориентации телефона.
         Все три группы и нижние действия укладываются в одну общую ширину панели. */
      #party-route-panel {
        box-sizing: border-box !important;
        width: 270px !important;
        min-width: 0 !important;
        max-width: calc(100vw - 12px) !important;
        grid-template-columns: 54px 90px minmax(0, 1fr) !important;
        grid-template-rows: auto 34px 22px !important;
        column-gap: 4px !important;
        padding: 4px !important;
        overflow: visible !important;
      }
      #party-route-panel .route-speeds {
        grid-column: 1 !important;
        width: 100% !important;
        min-width: 0 !important;
      }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march {
        grid-column: 2 !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 3px !important;
        padding-left: 3px !important;
        padding-right: 3px !important;
        font-size: 6px !important;
        white-space: nowrap !important;
      }
      #party-route-panel .route-reduced-speed span:first-child,
      #party-route-panel .route-forced-march span:first-child {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        white-space: nowrap !important;
      }
      #party-route-panel .route-reduced-speed .route-toggle,
      #party-route-panel .route-forced-march .route-toggle {
        flex: 0 0 14px !important;
        width: 14px !important;
        margin-left: auto !important;
      }
      #party-route-panel .route-info {
        grid-column: 3 !important;
        grid-row: 2 !important;
        width: 100% !important;
        min-width: 0 !important;
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        justify-content: stretch !important;
        gap: 2px !important;
      }
      #party-route-panel .route-stat {
        width: 100% !important;
        min-width: 0 !important;
      }
      #party-route-panel .route-actions {
        grid-column: 1 / -1 !important;
        grid-row: 3 !important;
        width: 100% !important;
        min-width: 0 !important;
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        column-gap: 3px !important;
      }
      #party-route-panel .route-action {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        font-size: 7px !important;
        padding: 1px !important;
        white-space: nowrap !important;
      }

      /* v27: альбомная мобильная панель — шире, но почти без увеличения высоты.
         Три верхних блока и три нижние кнопки используют одну и ту же сетку. */
      #party-route-panel {
        width: 410px !important;
        max-width: calc(100vw - 12px) !important;
        grid-template-columns: minmax(0, 110fr) minmax(0, 140fr) minmax(0, 138fr) !important;
        grid-template-rows: auto 36px 18px !important;
        column-gap: 5px !important;
        row-gap: 3px !important;
        padding: 5px !important;
        transform: translateX(-50%) scale(.60) !important;
        transform-origin: center bottom !important;
      }
      #party-route-panel .route-speeds,
      #party-route-panel .route-speed,
      #party-route-panel .route-info,
      #party-route-panel .route-stat {
        height: 36px !important;
      }
      #party-route-panel .route-speed-image {
        width: 34px !important;
        height: 34px !important;
        flex-basis: 34px !important;
      }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march {
        height: 17px !important;
        font-size: 7px !important;
        gap: 7px !important;
        padding-left: 5px !important;
        padding-right: 5px !important;
      }
      #party-route-panel .route-reduced-speed .route-toggle,
      #party-route-panel .route-forced-march .route-toggle {
        flex: 0 0 14px !important;
        width: 14px !important;
        margin-left: auto !important;
      }
      #party-route-panel .route-info {
        width: 100% !important;
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        gap: 3px !important;
      }
      #party-route-panel .route-stat {
        width: 100% !important;
        padding: 1px 2px !important;
      }
      #party-route-panel .route-actions {
        grid-template-columns: minmax(0, 110fr) minmax(0, 140fr) minmax(0, 138fr) !important;
        column-gap: 5px !important;
        height: 18px !important;
      }
      #party-route-panel .route-action {
        height: 18px !important;
        min-height: 18px !important;
        font-size: 8px !important;
        padding: 0 2px !important;
      }
    }


    /* v28: выравниваем нижние кнопки и колонки в альбомной версии;
       в портретной версии уплотняем внутреннюю сетку, не меняя положение панели. */
    @media screen and (max-height: 600px) and (max-width: 900px) and (orientation: landscape) and (pointer: coarse) {
      #party-route-panel {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
      #party-route-panel .route-speeds {
        gap: 8px !important;
        padding-left: 2px !important;
        padding-right: 2px !important;
      }
      #party-route-panel .route-actions {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      }
    }

    @media screen and (max-width: 600px) and (orientation: portrait) {
      #party-route-panel {
        box-sizing: border-box !important;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) minmax(0, 1fr) !important;
        grid-template-rows: auto 42px 27px !important;
        column-gap: 5px !important;
        row-gap: 4px !important;
        padding: 5px !important;
        overflow: hidden !important;
      }
      #party-route-panel .route-speeds {
        grid-column: 1 !important;
        grid-row: 2 !important;
        width: 100% !important;
        height: 42px !important;
        gap: 3px !important;
        min-width: 0 !important;
      }
      #party-route-panel .route-speed {
        flex: 1 1 0 !important;
        min-width: 0 !important;
        height: 42px !important;
        padding: 1px !important;
      }
      #party-route-panel .route-speed-image {
        width: min(100%, 31px) !important;
        height: min(100%, 31px) !important;
        flex-basis: auto !important;
      }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march {
        grid-column: 2 !important;
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        height: 19px !important;
        padding: 1px 4px !important;
        gap: 4px !important;
        box-sizing: border-box !important;
        font-size: clamp(6px, 1.65vw, 8px) !important;
        overflow: hidden !important;
      }
      #party-route-panel .route-reduced-speed { grid-row: 2 !important; align-self: start !important; }
      #party-route-panel .route-forced-march { grid-row: 2 !important; align-self: end !important; }
      #party-route-panel .route-reduced-speed span:first-child,
      #party-route-panel .route-forced-march span:first-child {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        overflow: hidden !important;
        text-overflow: clip !important;
        white-space: nowrap !important;
      }
      #party-route-panel .route-toggle {
        flex: 0 0 15px !important;
        width: 15px !important;
        height: 10px !important;
        margin-left: auto !important;
      }
      #party-route-panel .route-toggle::after {
        width: 6px !important;
        height: 6px !important;
        top: 1px !important;
        left: 1px !important;
      }
      #party-route-panel .route-reduced-speed.active .route-toggle::after,
      #party-route-panel .route-forced-march.active .route-toggle::after {
        transform: translateX(5px) !important;
      }
      #party-route-panel .route-info {
        grid-column: 3 !important;
        grid-row: 2 !important;
        display: grid !important;
        width: 100% !important;
        min-width: 0 !important;
        height: 42px !important;
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        gap: 2px !important;
      }
      #party-route-panel .route-stat {
        width: 100% !important;
        min-width: 0 !important;
        height: 42px !important;
        padding: 2px 0 !important;
        overflow: hidden !important;
      }
      #party-route-panel .route-stat-label {
        font-size: clamp(5px, 1.35vw, 6px) !important;
        margin-bottom: 3px !important;
        letter-spacing: 0 !important;
      }
      #party-route-panel .route-stat-value {
        font-size: clamp(6px, 1.8vw, 8px) !important;
        letter-spacing: -.02em !important;
      }
      #party-route-panel .route-actions {
        grid-column: 1 / -1 !important;
        grid-row: 3 !important;
        display: grid !important;
        width: 100% !important;
        min-width: 0 !important;
        height: 27px !important;
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        gap: 4px !important;
      }
      #party-route-panel .route-action {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        height: 27px !important;
        min-height: 0 !important;
        box-sizing: border-box !important;
        padding: 2px !important;
        font-size: clamp(8px, 2.2vw, 10px) !important;
      }
    }

    @media screen and (max-width: 380px) and (orientation: portrait) {
      #party-route-panel {
        grid-template-columns: minmax(0, .9fr) minmax(0, 1.25fr) minmax(0, .9fr) !important;
        column-gap: 3px !important;
        padding: 4px !important;
      }
      #party-route-panel .route-speeds,
      #party-route-panel .route-speed,
      #party-route-panel .route-info,
      #party-route-panel .route-stat { height: 36px !important; }
      #party-route-panel .route-speed-image {
        width: min(100%, 27px) !important;
        height: min(100%, 27px) !important;
      }
      #party-route-panel .route-stat-label { font-size: 5px !important; }
      #party-route-panel .route-stat-value { font-size: 6px !important; }
      #party-route-panel .route-action { font-size: 8px !important; }
    }


    /* v29: точнее совмещаем верхние блоки с соответствующими нижними кнопками. */
    @media screen and (max-height: 600px) and (max-width: 900px) and (orientation: landscape) and (pointer: coarse) {
      /* Убираем небольшой правый сдвиг группы темпов относительно кнопки «Вернуть». */
      #party-route-panel .route-speeds {
        position: relative !important;
        left: -2px !important;
      }
    }

    @media screen and (max-width: 600px) and (orientation: portrait) {
      /* Каждая верхняя группа получает ту же ширину, что и кнопка под ней. */
      #party-route-panel {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        column-gap: 4px !important;
      }
      #party-route-panel .route-speeds,
      #party-route-panel .route-info {
        width: 100% !important;
        min-width: 0 !important;
        box-sizing: border-box !important;
      }
      #party-route-panel .route-reduced-speed,
      #party-route-panel .route-forced-march {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }
      #party-route-panel .route-actions {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        gap: 4px !important;
      }
    }

    @media screen and (max-width: 380px) and (orientation: portrait) {
      #party-route-panel {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        column-gap: 4px !important;
      }
      #party-route-panel .route-actions {
        grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
        gap: 4px !important;
      }
    }

  `;

  document.head.appendChild(style);

  routePanel = document.createElement("div");
  routePanel.id = "party-route-panel";

  routePanel.innerHTML = `
    <div class="route-heading">Путешествие отряда</div>

    <div class="route-speeds" aria-label="Темп передвижения">
      <button class="route-speed" data-pace="slow" type="button" aria-label="Медленный темп">
        <img src="pace-slow.png" class="route-speed-image" alt="Медленный">
      </button>
      <button class="route-speed active" data-pace="normal" type="button" aria-label="Обычный темп" aria-pressed="true">
        <img src="pace-normal.png" class="route-speed-image" alt="Обычный">
      </button>
      <button class="route-speed" data-pace="fast" type="button" aria-label="Быстрый темп">
        <img src="pace-fast.png" class="route-speed-image" alt="Быстрый">
      </button>
    </div>

    <button class="route-reduced-speed" id="route-reduced-speed" type="button" aria-pressed="false">
      <span>Сниженная скорость</span>
      <span class="route-toggle" aria-hidden="true"></span>
    </button>
    <button class="route-forced-march" id="route-forced-march" type="button" aria-pressed="false">
      <span>Форсированный марш</span>
      <span class="route-toggle" aria-hidden="true"></span>
    </button>

    <div class="route-info" aria-label="Параметры путешествия">
      <div class="route-stat">
        <span class="route-stat-label">Лимит</span>
        <b class="route-stat-value" id="route-daily-limit">38.6 км</b>
      </div>
      <div class="route-stat">
        <span class="route-stat-label">Маршрут</span>
        <b class="route-stat-value" id="route-distance">0.0 км</b>
      </div>
      <div class="route-stat">
        <span class="route-stat-label">В пути</span>
        <b class="route-stat-value" id="route-days">0 дн.</b>
      </div>
    </div>

    <div class="route-actions">
      <button class="route-action route-undo" id="route-undo" type="button">Вернуть</button>
      <button class="route-action route-confirm" id="route-confirm" type="button">Подтвердить</button>
      <button class="route-action route-cancel" id="route-cancel" type="button">Сброс</button>
    </div>
  `;

  document.body.appendChild(routePanel);

  routeStatus = routePanel.querySelector(".route-info");
  routeConfirmButton = document.getElementById("route-confirm");

  // Выбор темпа
  routePanel.querySelectorAll(".route-speed").forEach(button => {
    button.addEventListener("click", function() {
      if (routeFinished || window.routePendingConfirmation || !window.routeMode) return;
      routePace = this.dataset.pace;

      routePanel.querySelectorAll(".route-speed").forEach(b => {
        const selected = b === this;
        b.classList.toggle("active", selected);
        b.setAttribute("aria-pressed", selected ? "true" : "false");
      });

      updateRouteLine(lastCursorPosition);
    });
  });

// Переключатель сниженной скорости
const reducedSpeedButton = document.getElementById("route-reduced-speed");

reducedSpeedButton.addEventListener("click", function() {
  if (routeFinished || window.routePendingConfirmation || !window.routeMode) return;
  routeSpeedReduced = !routeSpeedReduced;

  this.classList.toggle("active", routeSpeedReduced);

  this.setAttribute("aria-pressed", routeSpeedReduced);

  updateRouteLine(lastCursorPosition);
});

// Переключатель форсированного марша
const forcedMarchButton = document.getElementById("route-forced-march");

forcedMarchButton.addEventListener("click", function() {
  if (routeFinished || window.routePendingConfirmation) return;

  const fixedLength = getRouteTravelLength(routePoints);
  lastCursorPosition = null;

  if (!routeForcedMarch) {
    const currentSettlement = getLastPointAtSettlementCenter(routePoints);
    if (currentSettlement) {
      // Внутри поселения переключатель можно включить заранее. Сам марш
      // начнётся только после выхода за внешнюю визуальную границу.
      routeForcedMarch = true;
      routeForcedMarchPendingExit = true;
      routeForcedMarchStartDistance = fixedLength;
      routeForcedMarchEpochStartDistance = fixedLength;
      routeForcedMarchStartUnits = 0;
      this.classList.add("active");
      this.setAttribute("aria-pressed", "true");
      updateRouteLine();
      return;
    }

    const epochStart = getLastSettlementTransitEndDistance(routePoints);
    // Форсированный марш начинается там, где пользователь включил тумблер.
    // Не откатываем маршрут к предыдущему привалу: обычный участок от него
    // до текущей точки уже пройден и должен остаться обычным маршем.
    // Сохраняем также фактически накопленное время с последнего привала,
    // рассчитанное по темпу каждого пройденного сегмента.
    const elapsedSinceLastRest = getRouteElapsedUnitsSinceLastRest(
      routePoints, fixedLength, routeRestElapsedCarryUnits
    );

    routeForcedMarchEpochStartDistance = epochStart;
    routeForcedMarchStartDistance = fixedLength;
    routeForcedMarchStartUnits = elapsedSinceLastRest;
    routeForcedMarchPendingExit = false;
    routeForcedMarch = true;
    this.classList.add("active");
    this.setAttribute("aria-pressed", "true");
    console.log("Форсированный марш включён");
  } else {
    const forcedTime = routeForcedMarchPendingExit ? 0 :
      getRouteTravelTimeUnitsBetweenDistances(
        routePoints, routeForcedMarchStartDistance, fixedLength
      );
    const elapsedSincePreviousRest = routeForcedMarchStartUnits + forcedTime;

    if (!routeForcedMarchPendingExit && elapsedSincePreviousRest >= 1 - 0.001) {
      routeForcedSegments.push({
        start: routeForcedMarchStartDistance,
        end: fixedLength,
        startUnits: routeForcedMarchStartUnits,
        fixed: true
      });
      console.log("Форсированный марш завершён: создан один привал");
    } else if (!routeForcedMarchPendingExit) {
      routePoints = getRoutePointsUpToDistance(routePoints, routeForcedMarchStartDistance);
      const truncatedLength = getRouteTravelLength(routePoints);
      routeRestResetDistances = routeRestResetDistances.filter(distance => distance <= truncatedLength + 0.001);
      routeForcedSegments = routeForcedSegments.filter(segment => {
        const recalculated = getForcedSegmentDistances(segment);
        return recalculated.end <= routeForcedMarchStartDistance + 0.001;
      });
      console.log("Форсированный марш отменён: маршрут возвращён к началу марша");
    }

    routeForcedMarch = false;
    routeForcedMarchPendingExit = false;
    routeForcedMarchStartDistance = 0;
    routeForcedMarchStartUnits = 0;
    routeForcedMarchEpochStartDistance = 0;
    this.classList.remove("active");
    this.setAttribute("aria-pressed", "false");
  }

  updateRouteLine();
});

  // Подтверждение маршрута
  routeConfirmButton.addEventListener("click", function() {
if (!routeFinished) return;

// Сравниваем маршрут с последней опубликованной версией. Общий префикс
// остаётся статичным; анимация начнётся с первого изменённого сегмента.
const currentSnapshot = routePoints.map((point, index) => ({
  lat: Number(point.lat),
  lng: Number(point.lng),
  segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
  settlementId: point._routeSettlementId || null,
  ...getRoutePointTravelSettingsSnapshot(point, index)
}));
let commonPrefixLength = 0;
while (commonPrefixLength < currentSnapshot.length &&
       commonPrefixLength < lastConfirmedRoutePointSnapshot.length) {
  const current = currentSnapshot[commonPrefixLength];
  const previous = lastConfirmedRoutePointSnapshot[commonPrefixLength];
  const samePosition = Math.abs(current.lat - previous.lat) < 0.000001 &&
    Math.abs(current.lng - previous.lng) < 0.000001;
  const sameMode = current.segmentMode === previous.segmentMode &&
    String(current.settlementId || "") === String(previous.settlementId || "") &&
    current.segmentPace === previous.segmentPace &&
    current.segmentSpeedReduced === previous.segmentSpeedReduced;
  if (!samePosition || !sameMode) break;
  commonPrefixLength++;
}
const routeIsUnchanged = currentSnapshot.length === lastConfirmedRoutePointSnapshot.length &&
  commonPrefixLength === currentSnapshot.length;
let animationStartIndex = routeIsUnchanged
  ? currentSnapshot.length
  : (lastConfirmedRoutePointSnapshot.length === 0 ? 0 : Math.max(0, commonPrefixLength - 1));
let animationStartDistance = animationStartIndex >= routePoints.length
  ? getRouteTravelLength(routePoints)
  : getRouteTravelLength(routePoints.slice(0, Math.min(routePoints.length, animationStartIndex + 1)));

// Если редактор открыт во время незавершённой анимации, даже полностью
// неизменённый маршрут должен продолжить раскрытие с сохранённого прогресса.
// Только завершённая ранее анимация (без pendingRouteResumeState) пропускается.
const hadPendingRouteResumeState = Boolean(pendingRouteResumeState);
if (pendingRouteResumeState) {
  // Неизменённый пройденный префикс сохраняем целиком. Если он изменён,
  // находим последнюю совпадающую точку и повторяем анимацию только от неё.
  // К началу возвращаемся лишь когда не осталось ни одной общей точки.
  animationStartDistance = getRouteResumeDistanceAtLastCommonPoint(
    routePoints, pendingRouteResumeState
  );
  // Городские обводки до точки продолжения тоже уже были пройдены:
  // исключаем их из повторной анимации вместе с линией.
  animationStartIndex = 0;
  for (let i = 1; i < routePoints.length; i++) {
    if (getRouteTravelLength(routePoints.slice(0, i + 1)) <= animationStartDistance + 0.001) {
      animationStartIndex = i;
    } else break;
  }
  pendingRouteResumeState = null;
}

window.routeMode = false;
map.doubleClickZoom.enable();
window.routePendingConfirmation = false;

    const routePayload = {
      animationStartIndex,
      animationStartDistance,
      // Если маршрут редактируется, pendingRoutePlaybackResumeDistance
      // содержит сохранённую точку продолжения. Для нового маршрута это
      // значение null: начинаем движение с его первой точки, а не переносим
      // дистанцию старого завершённого маршрута на новую геометрию.
      movementStartDistance: Number.isFinite(pendingRoutePlaybackResumeDistance)
        ? Math.max(0, Number(pendingRoutePlaybackResumeDistance) || 0)
        : 0,
      movementCampRequired: pendingRoutePlaybackResumeCampRequired,
      movementCampHoursElapsed: Math.max(0, Number(window.partyPlaybackState && window.partyPlaybackState.campHoursElapsed) || 0),
      movementWorldTimeHours: window.getPartyGameTimeHours(),
      restElapsedCarryUnits: Math.max(0, Number(routeRestElapsedCarryUnits) || 0),
      restResetDistances: routeRestResetDistances.slice(),
      durationMs: typeof window.getRouteRevealDurationForCurrentRoute === "function"
        ? window.getRouteRevealDurationForCurrentRoute(animationStartDistance) : undefined,
      points: routePoints.map((point, index) => ({
        lat: point.lat,
        lng: point.lng,
        segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
        settlementId: point._routeSettlementId || null,
        ...getRoutePointTravelSettingsSnapshot(point, index)
      })),
      destinationSettlementId: window.routeDestinationCityId || null,
      destinationBoundaryPoint: window.routeDestinationBoundaryPoint
        ? { lat: window.routeDestinationBoundaryPoint.lat, lng: window.routeDestinationBoundaryPoint.lng }
        : null,
      destinationApproachPoint: window.routeDestinationApproachPoint
        ? { lat: window.routeDestinationApproachPoint.lat, lng: window.routeDestinationApproachPoint.lng }
        : null,
      pace: routePace,
      speedReduced: routeSpeedReduced,
      forcedMarch: routeForcedMarch,
      forcedMarchStartDistance: routeForcedMarchStartDistance,
      forcedMarchStartUnits: routeForcedMarchStartUnits,
      forcedMarchEpochStartDistance: routeForcedMarchEpochStartDistance,
      forcedMarchPendingExit: routeForcedMarchPendingExit,
      forcedSegments: window.routeForcedSegments.map(segment => ({ ...segment })),
      intermediateSettlementIds: Array.isArray(window.routeIntermediateCityIds)
        ? window.routeIntermediateCityIds.slice() : [],
      startedAt: Date.now() + 500,
      confirmedBy: window.dndFirebase && window.dndFirebase.uid
        ? window.dndFirebase.uid : null
    };

    pendingRoutePlaybackResumeDistance = null;
    pendingRoutePlaybackResumeCampRequired = false;
    lastCursorPosition = null;
    createRouteLaunchPanel();
    routePanel.style.display = "none";
    routeLaunchPanel.style.display = "block";
    // После каждого подтверждения панель запуска начинается с паузы:
    // раскрытие линии не должно автоматически двигать жетон отряда.
    const pauseButton = routeLaunchPanel.querySelector("#route-party-pause");
    const playButton = routeLaunchPanel.querySelector("#route-party-play");
    renderPartyPlaybackState({
      status: "paused",
      campRequired: Boolean(routePayload.movementCampRequired),
      restResetDistances: routePayload.restResetDistances.slice()
    });
    window.confirmedPartyRoute = routePayload.points;

    if (!window.publishPartyRoute) {
      console.error("Синхронизация маршрута ещё не готова");
      alert("Не удалось подтвердить маршрут: нет соединения с Firebase.");
      window.routePendingConfirmation = true;
      if (routeLaunchPanel) routeLaunchPanel.style.display = "none";
      routePanel.style.display = "grid";
      return;
    }

    window.publishPartyRoute(routePayload).then(function() {
      console.log("Маршрут опубликован для всех участников:", routePayload);
    }).catch(function(error) {
      console.error("Ошибка публикации маршрута:", error);
      alert("Не удалось опубликовать маршрут: " + error.message);
      window.routePendingConfirmation = true;
      if (routeLaunchPanel) routeLaunchPanel.style.display = "none";
      routePanel.style.display = "grid";
    });
  });

  // «Вернуть» работает только с двумя типами контрольных точек:
  // обычный привал и центр уже пройденного промежуточного поселения.
  document.getElementById("route-undo").addEventListener("click", function() {
    // После возврата к центру города, в котором отряд уже находится,
    // дальнейший откат запрещён: иначе город исчезнет из маршрута.
    if (!Array.isArray(routePoints) || routePoints.length <= 1 ||
        isRouteAtPausedIntermediateCityCenter()) return;
    const inferredStartArea = window.routeStartSettlementId != null
      ? (window.settlementAreas || []).find(item => String(item.id) === String(window.routeStartSettlementId))
      : (window.settlementAreas || []).find(item => item && item.center && routePoints[0] &&
          window.isRouteAtSettlementCenter(routePoints[0], item));
    const routeStartSettlementIds = Array.from(new Set([
      ...(window.routeStartSettlementId != null ? [String(window.routeStartSettlementId)] : []),
      ...(inferredStartArea && inferredStartArea.id != null ? [String(inferredStartArea.id)] : []),
      ...(Array.isArray(window.routeIntermediateCityIds)
        ? window.routeIntermediateCityIds.filter(id => {
            const area = (window.settlementAreas || []).find(item => String(item.id) === String(id));
            return Boolean(area && routePoints[0] && window.isRouteAtSettlementCenter(routePoints[0], area));
          }).map(String) : [])
    ]));
    const intermediateIdsBeforeUndo = (Array.isArray(window.routeIntermediateCityIds)
      ? window.routeIntermediateCityIds : []).map(id => String(id));
    if (window.routeDestinationCityId) {
      if (window.clearRouteDestinationSettlementTrace) {
        window.clearRouteDestinationSettlementTrace(window.routeDestinationCityId);
      }
      window.routeDestinationCityId = null;
      window.routeDestinationBoundaryPoint = null;
      window.routeDestinationApproachPoint = null;
          if (window.clearSettlementOutline) window.clearSettlementOutline();
    }

    stopRouteMarkerAnimation();
    if (pendingRouteClickTimer) {
      clearTimeout(pendingRouteClickTimer);
      pendingRouteClickTimer = null;
      pendingRouteClickPosition = null;
      pendingRouteClickPace = null;
      pendingRouteClickSpeedReduced = null;
    }

    const totalLength = getRouteTravelLength(routePoints);
    const dailyLimit = routePaceLimits[routePace] * (routeSpeedReduced ? 0.5 : 1);
    let targetDistance = 0;
    let targetSettlementIndex = -1;

    // Собираем все контрольные точки на текущем маршруте в одном списке.
    // Их ровно два типа: обычный привал и центр пройденного поселения.
    // Обычные клики/вершины маршрута и начало форсированного марша сюда
    // не попадают.
    const checkpoints = [];
    let rests = getNormalRestDistances(totalLength, dailyLimit, routePoints);

    // Если конец маршрута совпадает с обязательным привалом после
    // завершённого форсированного марша, этот привал не является отдельной
    // точкой возврата: «Вернуть» должно отменить весь форсированный участок
    // и вернуть маршрут к последнему обычному привалу перед разделителем.
    if (!routeForcedMarch && routeForcedSegments.length) {
      const lastForced = routeForcedSegments
        .map(segment => getForcedSegmentDistances(segment))
        .sort((a, b) => a.end - b.end)
        .slice(-1)[0];
      if (lastForced && Math.abs(lastForced.end - totalLength) <= 0.05) {
        rests = rests.filter(distance => distance < lastForced.end - 0.05);
      }
    }

    // Если маршрут завершён флажком во время активного форсированного марша,
    // обычный расчёт дневных привалов может принять разделитель в начале
    // марша и промежуточные крестики истощения за точки отмены. Для «Вернуть»
    // весь участок от начала активного марша до флажка считается единым
    // действием: оставляем только привалы ДО начала марша и сам привал,
    // с которого марш начался.
    if (routeForcedMarch && !routeForcedMarchPendingExit) {
      rests = rests.filter(distance =>
        distance <= routeForcedMarchStartDistance + 0.001
      );
    }

    function routeIndexAtDistance(distance) {
      let passed = 0;
      for (let i = 1; i < routePoints.length; i++) {
        passed += getRouteTravelLength([routePoints[i - 1], routePoints[i]]);
        if (passed >= distance - 0.001) return i;
      }
      return Math.max(0, routePoints.length - 1);
    }

    rests.forEach(distance => {
      if (distance < totalLength - 0.01) {
        checkpoints.push({
          type: "rest",
          distance,
          index: routeIndexAtDistance(distance)
        });
      }
    });

    // Центр поселения — контрольная точка, если маршрут уже продолжился
    // дальше него. Если центр является концом маршрута, возврат отменяет
    // сам вход в этот город и выбирает предыдущий привал/город.
    let passed = 0;
    for (let i = 1; i < routePoints.length; i++) {
      const point = routePoints[i];
      if (getRouteSegmentMode(point) === "settlement-zero" && point._routeSettlementId) {
        const area = (window.settlementAreas || []).find(item =>
          String(item.id) === String(point._routeSettlementId)
        );
        if (area && window.isRouteAtSettlementCenter(point, area) && i < routePoints.length - 1) {
          checkpoints.push({ type: "settlement", distance: passed, index: i });
        }
      }
      passed += getRouteTravelLength([routePoints[i - 1], point]);
    }

    // Выбираем последнюю по порядку контрольную точку на маршруте.
    checkpoints.sort((a, b) =>
      Math.abs(a.distance - b.distance) > 0.001
        ? a.distance - b.distance
        : a.index - b.index
    );
    const lastCheckpoint = checkpoints.length ? checkpoints[checkpoints.length - 1] : null;
    if (lastCheckpoint) {
      targetDistance = lastCheckpoint.distance;
      if (lastCheckpoint.type === "settlement") {
        targetSettlementIndex = lastCheckpoint.index;
      }
    }

    // Если контрольная точка — город, обрезаем маршрут по индексу,
    // чтобы гарантированно сохранить нулевой переход до его центра.
    // Для привала используем точную дистанцию по существующей геометрии.
    if (targetSettlementIndex >= 0) {
      routePoints = routePoints.slice(0, targetSettlementIndex + 1);
    } else {
      routePoints = getRoutePointsUpToDistance(routePoints, targetDistance);
    }
    const rollbackLength = getRouteTravelLength(routePoints);
    routeRestResetDistances = routeRestResetDistances.filter(distance => distance <= rollbackLength + 0.001);

    // «Вернуть» не вводит отдельную точку возобновления: оно лишь
    // ограничивает текущий маршрут. Если исходная анимация уже завершилась
    // и снимка прогресса нет, фиксируем обрезанный маршрут как достигнутый
    // префикс. Общий алгоритм возобновления затем сам ограничит его новой
    // геометрией и продолжит с последней общей точки.
    if (lastConfirmedRoutePointSnapshot.length > 0 && !pendingRouteResumeState) {
      const rollbackDistance = getRouteTravelLength(routePoints);
      pendingRouteResumeState = {
        distance: rollbackDistance,
        prefix: routePoints.map((point, index) => ({
          lat: Number(point.lat),
          lng: Number(point.lng),
          segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
          settlementId: point._routeSettlementId || null,
          ...getRoutePointTravelSettingsSnapshot(point, index)
        })),
        routeSnapshot: routePoints.map((point, index) => ({
          lat: Number(point.lat),
          lng: Number(point.lng),
          segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
          settlementId: point._routeSettlementId || null,
          ...getRoutePointTravelSettingsSnapshot(point, index)
        }))
      };
    }

    // Оставляем выделенными только те города, чьи центры реально остались
    // в маршруте. Более поздние поселения снимаются автоматически.
    window.routeIntermediateCityIds = Array.from(new Set([
      ...routeStartSettlementIds,
      ...(Array.isArray(window.routeIntermediateCityIds) ? window.routeIntermediateCityIds : [])
        .filter(id => {
          const area = (window.settlementAreas || []).find(item => String(item.id) === String(id));
          return !!(area && routePoints.some(point =>
            String(point._routeSettlementId || "") === String(id) &&
            getRouteSegmentMode(point) === "settlement-zero" &&
            window.isRouteAtSettlementCenter(point, area)
          ));
        }).map(String)
    ]));
    window.routeIntermediateSettlementUndoSnapshots = [];
    // Удаляем контуры только тех промежуточных городов, которые возврат
    // исключил из маршрута; сохранённые города остаются нетронутыми.
    const retainedIntermediateIds = new Set((window.routeIntermediateCityIds || []).map(id => String(id)));
    intermediateIdsBeforeUndo.forEach(id => {
      if (!retainedIntermediateIds.has(id) && !routeStartSettlementIds.includes(id) &&
          window.clearRouteDestinationSettlementTrace) {
        window.clearRouteDestinationSettlementTrace(id);
      }
    });
    // Восстанавливаем завершённую обводку стартового города независимо
    // от того, до какой контрольной точки вернулась команда. Иначе после
    // перезагрузки очистка обводки конечного города могла оставить старт
    // без визуального контура.
    routeStartSettlementIds.forEach(id => {
      const area = (window.settlementAreas || []).find(item => String(item.id) === String(id));
      if (area && typeof window.completeRouteSettlementOutline === "function") {
        window.completeRouteSettlementOutline(area);
      }
    });
    refreshRouteIntermediateCityOutlines();

    if (!routeForcedMarch) {
      routeForcedMarchPendingExit = false;
      routeForcedMarchEpochStartDistance = getLastSettlementTransitEndDistance(routePoints);
    }

    const actualLength = getRouteTravelLength(routePoints);
    if (routeForcedMarch && routeForcedMarchStartDistance >= actualLength - 0.001) {
      routeForcedMarch = false;
      routeForcedMarchStartDistance = 0;
      routeForcedMarchStartUnits = 0;
      routeForcedMarchEpochStartDistance = 0;
      routeForcedMarchPendingExit = false;
      const forcedButton = document.getElementById("route-forced-march");
      if (forcedButton) {
        forcedButton.classList.remove("active");
        forcedButton.setAttribute("aria-pressed", "false");
      }
    }
    routeForcedSegments = routeForcedSegments.filter(segment => {
      const recalculated = getForcedSegmentDistances(segment);
      return recalculated.end <= targetDistance + 0.05 &&
        recalculated.end <= actualLength + 0.05;
    });

    if (routeFinished) {
      routeFinished = false;
      window.routeEditingConfirmedRoute = false;
      window.routePendingConfirmation = false;
      window.routeMode = true;
      map.doubleClickZoom.disable();
    }

    lastCursorPosition = null;
    updateRouteLine();
    console.log("Маршрут возвращён к последней контрольной точке");
  });

  // Кнопка и клавиша Escape используют одну и ту же отмену.
  document.getElementById("route-cancel").addEventListener("click", cancelPartyRoute);
  window.addEventListener("cancel-party-route", cancelPartyRoute);

}

// =====================================
// ДЛИНА МАРШРУТА
// =====================================

function getRouteLength(points) {
  let total = 0;

  for (let i = 1; i < points.length; i++) {
    const dy = points[i].lat - points[i - 1].lat;
    const dx = points[i].lng - points[i - 1].lng;

    if (getRouteSegmentMode(points[i]) === "settlement-zero") continue;
    total += Math.sqrt(dx * dx + dy * dy);
  }

  return total;
}

// =====================================
// ТРУДНОПРОХОДИМАЯ МЕСТНОСТЬ: МЕТРИКА ПУТИ
// =====================================

// Внутри зоны местности каждый пройденный отрезок считается за двойное
// расстояние для расчёта времени, дневных переходов и привалов.
// Геометрическая длина маршрута при этом остаётся прежней.
function isPointInsideTerrain(point) {
  const areas = Array.isArray(window.terrainAreas) ? window.terrainAreas : [];
  return areas.some(area => {
    const polygon = area && Array.isArray(area.points) ? area.points : [];
    if (polygon.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = Number(polygon[i].lng), yi = Number(polygon[i].lat);
      const xj = Number(polygon[j].lng), yj = Number(polygon[j].lat);
      const intersects = ((yi > point.lat) !== (yj > point.lat)) &&
        (point.lng < (xj - xi) * (point.lat - yi) / ((yj - yi) || 0.0000001) + xi);
      if (intersects) inside = !inside;
    }
    return inside;
  });
}

// Служебные метки хранят тип отрезка, который заканчивается в данной точке.
// Они сериализуются отдельно в Firebase, поэтому не зависят от внутреннего
// устройства Leaflet LatLng.
function setRouteSegmentMode(point, mode, settlementId = null) {
  if (!point) return point;
  point._routeSegmentMode = mode || "normal";
  if (settlementId !== null && settlementId !== undefined) {
    point._routeSettlementId = String(settlementId);
  }
  return point;
}
// Доступ к метаданным сегментов из обработчиков поселений вне initializeParty.
window.setRouteSegmentMode = setRouteSegmentMode;

function copyRoutePointMetadata(source, target) {
  if (!source || !target) return target;
  if (source._routeSegmentMode) target._routeSegmentMode = source._routeSegmentMode;
  if (source._routeSettlementId !== undefined) {
    target._routeSettlementId = source._routeSettlementId;
  }
  if (source._routePace !== undefined) target._routePace = source._routePace;
  if (source._routeSpeedReduced !== undefined) {
    target._routeSpeedReduced = Boolean(source._routeSpeedReduced);
  }
  return target;
}
// Эта функция нужна также обработчикам выбора промежуточного поселения,
// которые выполняются вне локальной области initializeParty().
window.copyRoutePointMetadata = copyRoutePointMetadata;

function getRouteSegmentMode(point) {
  return point && point._routeSegmentMode ? point._routeSegmentMode : "normal";
}

// Возвращает интервалы пути, на которых жетоны и маршевые механики отключены.
// Смежные входной/внутренний/выходной сегменты объединяются в один интервал.
function getRouteSettlementTransitIntervals(points) {
  const intervals = [];
  let passed = 0;
  let active = null;

  for (let i = 1; i < (points || []).length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const mode = getRouteSegmentMode(end);
    const parts = getRouteSegmentTerrainParts(start, end);
    const length = parts.reduce((sum, part) => sum + part.travelLength, 0);
    const isTransit = mode === "settlement-count-only" || mode === "settlement-zero";

    if (isTransit) {
      if (!active) active = { start: passed, end: passed, settlementId: end._routeSettlementId || null };
      active.end = passed + length;
      if (end._routeSettlementId) active.settlementId = String(end._routeSettlementId);
    } else if (active) {
      intervals.push(active);
      active = null;
    }
    passed += length;
  }
  if (active) intervals.push(active);
  return intervals;
}
// Функция используется также из Firebase-модуля, поэтому явно публикуем её.
window.getRouteSettlementTransitIntervals = getRouteSettlementTransitIntervals;

function getLastSettlementTransitEndDistance(points) {
  const intervals = getRouteSettlementTransitIntervals(points || routePoints);
  return intervals.length ? intervals[intervals.length - 1].end : 0;
}

// По обычному маршруту поселение не сбрасывает дневной прогресс: время,
// набранное до входа, продолжает учитываться после выхода. Исключение —
// вход в поселение в рамках форсированного марша: для него сохраняем прежнее
// поведение с новым отсчётом после выхода из города.
function getSettlementDayResetExitDistances(points) {
  const intervals = getRouteSettlementTransitIntervals(points || routePoints);
  const forcedSegments = (Array.isArray(routeForcedSegments) ? routeForcedSegments : [])
    .map(segment => getForcedSegmentDistances(segment));
  return intervals.filter(interval => {
    const start = Number(interval.start) || 0;
    const end = Number(interval.end) || start;
    const overlapsForcedSegment = forcedSegments.some(segment =>
      segment.start <= end + 0.05 && segment.end >= start - 0.05
    );
    const belongsToActiveForcedMarch = Boolean(routeForcedMarch) &&
      Number(routeForcedMarchStartDistance) <= end + 0.05;
    return overlapsForcedSegment || belongsToActiveForcedMarch;
  }).map(interval => Number(interval.end)).filter(Number.isFinite);
}
window.getLastSettlementTransitEndDistance = getLastSettlementTransitEndDistance;

function isRouteAtSettlementCenter(point, area) {
  if (!point || !area || !area.center) return false;
  return Math.hypot(Number(point.lat) - Number(area.center.lat), Number(point.lng) - Number(area.center.lng)) < 0.00002;
}
// Функция объявлена внутри initializeParty(), но также используется
// обработчиками прокладки маршрута, расположенными вне этой области видимости.
// Публикуем ту же реализацию, не создавая второй независимой копии.
window.isRouteAtSettlementCenter = isRouteAtSettlementCenter;

function getRouteSegmentTerrainParts(start, end) {
  const dx = end.lng - start.lng;
  const dy = end.lat - start.lat;
  const rawLength = Math.hypot(dx, dy);
  if (rawLength < 0.000001) return [];

  // Соединение центра поселения с фактической границей геометрически
  // существует, но не имеет длины и не участвует ни в одной механике.
  if (getRouteSegmentMode(end) === "settlement-zero") {
    return [{
      t0: 0, t1: 1, inside: false, rawLength,
      travelLength: 0, settlementTransit: true, zeroLength: true
    }];
  }

  const cuts = [0, 1];
  const areas = Array.isArray(window.terrainAreas) ? window.terrainAreas : [];

  // Находим пересечения отрезка маршрута со всеми границами зон.
  areas.forEach(area => {
    const polygon = area && Array.isArray(area.points) ? area.points : [];
    if (polygon.length < 3) return;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      const ex = Number(b.lng) - Number(a.lng);
      const ey = Number(b.lat) - Number(a.lat);
      const denominator = dx * ey - dy * ex;
      if (Math.abs(denominator) < 1e-12) continue;
      const ax = Number(a.lng) - start.lng;
      const ay = Number(a.lat) - start.lat;
      const t = (ax * ey - ay * ex) / denominator;
      const u = (ax * dy - ay * dx) / denominator;
      if (t > 0.000001 && t < 0.999999 && u >= -0.000001 && u <= 1.000001) {
        cuts.push(t);
      }
    }
  });

  cuts.sort((a, b) => a - b);
  const uniqueCuts = cuts.filter((value, index) =>
    index === 0 || Math.abs(value - cuts[index - 1]) > 0.000001
  );

  const parts = [];
  for (let i = 1; i < uniqueCuts.length; i++) {
    const t0 = uniqueCuts[i - 1];
    const t1 = uniqueCuts[i];
    if (t1 - t0 < 0.000001) continue;
    const middleT = (t0 + t1) / 2;
    const middle = {
      lat: start.lat + dy * middleT,
      lng: start.lng + dx * middleT
    };
    const inside = isPointInsideTerrain(middle);
    const rawPartLength = rawLength * (t1 - t0);
    parts.push({
      t0,
      t1,
      inside,
      rawLength: rawPartLength,
      travelLength: rawPartLength * (inside ? 2 : 1)
    });
  }
  return parts;
}

function getRouteTravelLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    getRouteSegmentTerrainParts(points[i - 1], points[i]).forEach(part => {
      total += part.travelLength;
    });
  }
  return total;
}
// Используется также функциями выбора поселения, расположенными вне initializeParty.
window.getRouteTravelLength = getRouteTravelLength;

// Получает интервалы внутри труднопроходимых зон в шкале времени пути.
function getTerrainTravelIntervals(points) {
  const intervals = [];
  let travelPassed = 0;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const dx = end.lng - start.lng;
    const dy = end.lat - start.lat;
    getRouteSegmentTerrainParts(start, end).forEach(part => {
      const partTravelStart = travelPassed;
      const partTravelEnd = partTravelStart + part.travelLength;
      if (part.inside && partTravelEnd > partTravelStart + 0.001) {
        intervals.push({ start: partTravelStart, end: partTravelEnd });
      }
      travelPassed = partTravelEnd;
    });
  }
  return intervals;
}

// Экранное расстояние вдоль визуальной линии. Используется только для
// равномерного по пикселям проявления штрихов, а не для расчёта пути.
function getRouteScreenDistanceAtDistance(points, targetDistance) {
  if (!points || points.length < 2) return 0;
  let travelPassed = 0;
  let screenPassed = 0;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const current = points[i];
    const a = map.latLngToLayerPoint(previous);
    const b = map.latLngToLayerPoint(current);
    const fullScreenLength = a.distanceTo(b);
    const parts = getRouteSegmentTerrainParts(previous, current);
    const fullRawLength = Math.hypot(current.lat - previous.lat, current.lng - previous.lng);
    for (const part of parts) {
      const partTravelLength = part.travelLength;
      const partScreenLength = part.zeroLength ? 0 : (fullRawLength > 0
        ? fullScreenLength * (part.t1 - part.t0)
        : 0);
      if (partTravelLength <= 0.000001) continue;
      if (travelPassed + partTravelLength >= targetDistance - 0.001) {
        const fraction = partTravelLength > 0
          ? Math.max(0, Math.min(1, (targetDistance - travelPassed) / partTravelLength))
          : 0;
        return screenPassed + partScreenLength * fraction;
      }
      travelPassed += partTravelLength;
      screenPassed += partScreenLength;
    }
  }
  return screenPassed;
}

// =====================================
// ВИЗУАЛЬНАЯ ОБРАБОТКА ЛИНИИ МАРШРУТА
// =====================================

function createRouteDisplayPoints(points, protectedDistances = []) {
  if (points.length < 2) return points;

  const roundedPoints = [];
  const cornerRadius = 30;

  // Скругляем углы, только если в маршруте есть хотя бы 3 точки.
  // Накопленные расстояния считаем один раз: прежний вложенный цикл
  // пересчитывал длину всех предыдущих сегментов для каждого угла (O(n²)).
  roundedPoints.push(points[0]);
  const cumulativeTravelDistances = new Array(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    cumulativeTravelDistances[i] = cumulativeTravelDistances[i - 1] +
      getRouteTravelLength([points[i - 1], points[i]]);
  }

  if (points.length >= 3) {
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const corner = points[i];
      const next = points[i + 1];

      // Не скругляем вершину, если на ней расположен привал или другой маркер.
      const cornerDistance = cumulativeTravelDistances[i];
      // Не сглаживаем повороты рядом с привалом/маркером: иначе
      // следующий резкий изгиб может визуально утянуть линию от точки привала.
      const isSettlementTransitCorner =
        getRouteSegmentMode(corner) !== "normal" || getRouteSegmentMode(next) !== "normal";
      const isProtectedCorner = isSettlementTransitCorner || protectedDistances.some(
        distance => Math.abs(distance - cornerDistance) <= cornerRadius * 2
      );
      if (isProtectedCorner) {
        roundedPoints.push(corner);
        continue;
      }

      const dx1 = prev.lng - corner.lng;
      const dy1 = prev.lat - corner.lat;
      const dx2 = next.lng - corner.lng;
      const dy2 = next.lat - corner.lat;

      const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
      const len2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);

      if (len1 < 1 || len2 < 1) {
        roundedPoints.push(corner);
        continue;
      }

      const cut1 = Math.min(cornerRadius, len1 * 0.4);
      const cut2 = Math.min(cornerRadius, len2 * 0.4);

      const before = L.latLng(
        corner.lat + dy1 / len1 * cut1,
        corner.lng + dx1 / len1 * cut1
      );

      const after = L.latLng(
        corner.lat + dy2 / len2 * cut2,
        corner.lng + dx2 / len2 * cut2
      );

      roundedPoints.push(before);

      // Плавная кривая Безье вокруг угла
      for (let j = 1; j <= 5; j++) {
        const t = j / 6;
        const oneMinusT = 1 - t;

        roundedPoints.push(L.latLng(
          oneMinusT * oneMinusT * before.lat +
          2 * oneMinusT * t * corner.lat +
          t * t * after.lat,

          oneMinusT * oneMinusT * before.lng +
          2 * oneMinusT * t * corner.lng +
          t * t * after.lng
        ));
      }

      roundedPoints.push(after);
    }
  }

  roundedPoints.push(points[points.length - 1]);

  // Добавляем небольшую хаотичную неровность
  const result = [roundedPoints[0]];

  for (let i = 1; i < roundedPoints.length; i++) {
    const start = roundedPoints[i - 1];
    const end = roundedPoints[i];

    const dx = end.lng - start.lng;
    const dy = end.lat - start.lat;
    const length = Math.sqrt(dx * dx + dy * dy);

    // Короткие участки не изменяем
    if (length < 60) {
      result.push(end);
      continue;
    }

    const steps = Math.floor(length / 20);

    for (let j = 1; j <= steps; j++) {
      const t = j / (steps + 1);

      // Детерминированное псевдослучайное отклонение
      const seed = (
        start.lat * 12.9898 +
        start.lng * 78.233 +
        end.lat * 37.719 +
        end.lng * 19.913 +
        j * 53.117
      );

      const random = Math.sin(seed) * 43758.5453;
      const noise = (random - Math.floor(random)) * 2 - 1;

      // Отклонение плавно уменьшается у концов отрезка
      const taper = Math.sin(Math.PI * t);
      const offset = noise * 8 * taper;

      result.push(copyRoutePointMetadata(end, L.latLng(
        start.lat + dy * t + (dx / length) * offset,
        start.lng + dx * t - (dy / length) * offset
      )));
    }

    result.push(end);
  }

  return result;
}

// Получение координаты на определённом расстоянии пути
function getRoutePointAtDistance(points, targetDistance) {
  let passed = 0;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const dx = end.lng - start.lng;
    const dy = end.lat - start.lat;
    const parts = getRouteSegmentTerrainParts(start, end);
    for (const part of parts) {
      if (part.travelLength <= 0.000001) continue;
      if (passed + part.travelLength >= targetDistance - 0.000001) {
        const withinPart = Math.max(0, targetDistance - passed);
        const rawWithinPart = withinPart / (part.inside ? 2 : 1);
        const rawLength = Math.hypot(dx, dy);
        const t = rawLength > 0 ? part.t0 + rawWithinPart / rawLength : part.t0;
        return copyRoutePointMetadata(end, L.latLng(start.lat + dy * t, start.lng + dx * t));
      }
      passed += part.travelLength;
    }
  }
  return points.length ? points[points.length - 1] : null;
}

// Возвращает часть маршрута до указанного расстояния
function getRoutePointsUpToDistance(points, targetDistance) {
  if (!points.length) return [];
  if (targetDistance <= 0) return [points[0]];
  const totalLength = getRouteTravelLength(points);
  if (targetDistance >= totalLength) return [...points];

  const result = [points[0]];
  let passed = 0;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const dx = end.lng - start.lng;
    const dy = end.lat - start.lat;
    for (const part of getRouteSegmentTerrainParts(start, end)) {
      if (passed + part.travelLength <= targetDistance + 0.001) {
        const partEnd = copyRoutePointMetadata(end, L.latLng(
          start.lat + dy * part.t1,
          start.lng + dx * part.t1
        ));
        const last = result[result.length - 1];
        if (!last || Math.hypot(last.lat - partEnd.lat, last.lng - partEnd.lng) > 0.000001) {
          result.push(partEnd);
        }
        passed += part.travelLength;
        if (passed >= targetDistance - 0.001) return result;
      } else {
        const remainingTravel = Math.max(0, targetDistance - passed);
        const rawWithin = remainingTravel / (part.inside ? 2 : 1);
        const rawLength = Math.hypot(dx, dy);
        const t = part.t0 + (rawLength > 0 ? rawWithin / rawLength : 0);
        result.push(copyRoutePointMetadata(end, L.latLng(start.lat + dy * t, start.lng + dx * t)));
        return result;
      }
    }
  }
  return result;
}

// Вставляет в геометрию точные точки на заданных расстояниях.
// Это гарантирует, что привалы, черты и крестики лежат непосредственно на линии.
function getRoutePointsWithDistanceAnchors(points, distances) {
  if (points.length < 2) return [...points];
  const entries = [];
  let passed = 0;
  points.forEach((point, index) => {
    if (index > 0) {
      passed += getRouteTravelLength([points[index - 1], point]);
    }
    entries.push({ distance: passed, point });
  });
  distances.forEach(distance => {
    if (distance < -0.001 || distance > passed + 0.001) return;
    const point = getRoutePointAtDistance(points, Math.max(0, Math.min(passed, distance)));
    if (point) entries.push({ distance: Math.max(0, Math.min(passed, distance)), point });
  });
  entries.sort((a, b) => a.distance - b.distance);
  const result = [];
  entries.forEach(entry => {
    const last = result[result.length - 1];
    if (!last || Math.hypot(entry.point.lat - last.lat, entry.point.lng - last.lng) > 0.000001) {
      result.push(entry.point);
    }
  });
  return result;
}

// Возвращает исходную геометрию маршрута между двумя расстояниями.
function getRoutePointsBetweenDistances(points, startDistance, endDistance) {
  const totalLength = getRouteTravelLength(points);
  const start = Math.max(0, Math.min(totalLength, startDistance));
  const end = Math.max(start, Math.min(totalLength, endDistance));
  const anchored = getRoutePointsWithDistanceAnchors(points, [start, end]);
  const result = [];
  let passed = 0;
  anchored.forEach((point, index) => {
    if (index > 0) passed += getRouteTravelLength([anchored[index - 1], point]);
    if (passed >= start - 0.01 && passed <= end + 0.01) result.push(point);
  });
  return result;
}

// Угол поперечной черты в экранных координатах карты.
function getPerpendicularRouteAngle(points, targetDistance) {
  let passed = 0;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const current = points[i];
    const routeLength = getRouteTravelLength([previous, current]);
    if (routeLength < 0.001) continue;

    if (passed + routeLength >= targetDistance - 0.001) {
      // Для направления используем экранные координаты, а для поиска
      // нужного сегмента — те же координатные единицы, что и длина маршрута.
      const a = map.latLngToLayerPoint(previous);
      const b = map.latLngToLayerPoint(current);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      return Math.atan2(dy, dx) * 180 / Math.PI + 90;
    }
    passed += routeLength;
  }
  return 90;
}

// Переводит сохранённый форсированный участок в абсолютные расстояния.
// Новые сегменты хранят start/end как неизменяемые координаты маршрута;
// старый формат startUnits/lengthUnits поддерживается для прежних публикаций.
function getForcedSegmentDistances(segment, legacyDailyLimit) {
  if (segment && segment.fixed === true) {
    return {
      start: Number(segment.start) || 0,
      end: Number(segment.end) || 0,
      startUnits: Math.max(0, Math.min(0.999999, Number(segment.startUnits) || 0))
    };
  }
  if (segment && Number.isFinite(segment.start) && Number.isFinite(segment.end) &&
      !Number.isFinite(segment.startUnits) && !Number.isFinite(segment.lengthUnits)) {
    return { start: Number(segment.start), end: Number(segment.end), startUnits: 0 };
  }
  const dailyLimit = Number(legacyDailyLimit) > 0
    ? Number(legacyDailyLimit)
    : routePaceLimits[routePace] * (routeSpeedReduced ? 0.5 : 1);
  const base = Number.isFinite(segment.epochStartDistance)
    ? segment.epochStartDistance : 0;
  const start = Number.isFinite(segment.startUnits)
    ? base + segment.startUnits * dailyLimit
    : segment.start;
  const length = Number.isFinite(segment.lengthUnits)
    ? segment.lengthUnits * dailyLimit
    : segment.end - segment.start;
  const end = Number.isFinite(segment.fixedEndDistance)
    ? Math.max(start, segment.fixedEndDistance) : start + length;
  return { start, end, startUnits: 0 };
}

// Время прохождения отрезка измеряется в долях игрового дня.
// Для каждого отрезка берутся параметры с его конечной точки.
function getRouteTravelTimeUnitsBetweenDistances(points, startDistance, endDistance) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  const start = Math.max(0, Number(startDistance) || 0);
  const end = Math.max(start, Number(endDistance) || 0);
  let passed = 0;
  let units = 0;
  for (let i = 1; i < points.length; i++) {
    const pointStart = passed;
    const segmentLength = getRouteTravelLength([points[i - 1], points[i]]);
    const pointEnd = pointStart + segmentLength;
    const overlapStart = Math.max(start, pointStart);
    const overlapEnd = Math.min(end, pointEnd);
    if (overlapEnd > overlapStart + 0.000001) {
      const dailyLimit = getRouteSegmentDailyLimit(points[i]);
      if (dailyLimit > 0) units += (overlapEnd - overlapStart) / dailyLimit;
    }
    passed = pointEnd;
    if (passed >= end - 0.000001) break;
  }
  return units;
}

// Считает игровое время именно так, как его проходит маркер: скрытый
// переход через поселение визуально ускорен в 8 раз и поэтому занимает
// в игровом времени в 8 раз меньше обычного участка.
function getRoutePlaybackTimeUnitsBetweenDistances(points, startDistance, endDistance) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  const start = Math.max(0, Number(startDistance) || 0);
  const end = Math.max(start, Number(endDistance) || 0);
  let passed = 0;
  let units = 0;
  for (let i = 1; i < points.length; i++) {
    const point = points[i];
    const segmentLength = getRouteTravelLength([points[i - 1], point]);
    const segmentStart = passed;
    const segmentEnd = segmentStart + segmentLength;
    const overlapStart = Math.max(start, segmentStart);
    const overlapEnd = Math.min(end, segmentEnd);
    if (overlapEnd > overlapStart + 0.000001) {
      const transit = getRouteSegmentMode(point) === "settlement-count-only" ||
        getRouteSegmentMode(point) === "settlement-zero";
      const dailyLimit = getRouteSegmentDailyLimit(point) * (transit ? 8 : 1);
      if (dailyLimit > 0) units += (overlapEnd - overlapStart) / dailyLimit;
    }
    passed = segmentEnd;
    if (passed >= end - 0.000001) break;
  }
  return units;
}

// Игровые часы хранят накопленное время в момент последнего изменения
// состояния движения. Во время движения к нему добавляется время текущего
// участка маршрута; пауза и построение маршрута сами по себе часы не двигают.
window.getPartyGameTimeHours = function(state = window.partyPlaybackState, now = window.getSynchronizedRouteNow()) {
  if (!state) return 0;
  const baseHours = Math.max(0, Number(state.worldTimeHours) || 0);
  if (state.status !== "playing" || !Array.isArray(routePoints) || routePoints.length < 2) {
    return baseHours;
  }
  const currentDistance = window.getPartyPlaybackDistance(state, now);
  const startDistance = Math.max(0, Number(state.startDistance) || 0);
  const travelUnits = getRoutePlaybackTimeUnitsBetweenDistances(routePoints, startDistance, currentDistance);
  return baseHours + travelUnits * 8;
};

window.getPartyTravelElapsedHours = function(state = window.partyPlaybackState, now = window.getSynchronizedRouteNow()) {
  if (!state) return 0;
  const baseHours = Math.max(0, Number(state.travelElapsedHours) || 0);
  if (state.status !== "playing" || !Array.isArray(routePoints) || routePoints.length < 2) return baseHours;
  const currentDistance = window.getPartyPlaybackDistance(state, now);
  const startDistance = Math.max(0, Number(state.startDistance) || 0);
  // Дорожные проверки используют ту же модель фактического времени пути,
  // что и расчёт расстояния до привала. Визуально ускоренный проход через
  // поселение не должен сокращать накопленное время для дорожных событий.
  const travelUnits = getRouteTravelTimeUnitsBetweenDistances(routePoints, startDistance, currentDistance);
  return baseHours + travelUnits * 8;
};

window.updateCelestialClock = function(state = window.partyPlaybackState, now = window.getSynchronizedRouteNow()) {
  const clock = document.getElementById("celestial-clock");
  const disc = document.getElementById("celestial-clock-disc");
  const nightLayer = document.getElementById("celestial-light-night");
  const sunsetLayer = document.getElementById("celestial-light-sunset");
  const dawnLayer = document.getElementById("celestial-light-dawn");
  if (!clock || !disc || !state) return;

  const hours = window.getPartyGameTimeHours(state, now);
  // Освещение использует тот же игровой момент, что и верхние часы,
  // но только читает его и не вмешивается в расчёты маршрута.
  // Если во время перехода приходит повторный Firebase-снимок с тем же
  // игровым временем, он не должен отменять уже идущую анимацию.
  const animationInProgress = Boolean(window.celestialLightAnimationFrame);
  const previousHours = animationInProgress &&
      Number.isFinite(Number(window.celestialLightAnimationCurrentHours))
    ? Number(window.celestialLightAnimationCurrentHours)
    : Number(disc.dataset.gameHours);
  const hasPreviousValue = Number.isFinite(previousHours);
  const deltaHours = hasPreviousValue ? hours - previousHours : 0;
  if (animationInProgress && state.status !== "playing" &&
      Number.isFinite(Number(window.celestialLightAnimationTargetHours)) &&
      Math.abs(Number(window.celestialLightAnimationTargetHours) - hours) < 0.0001) {
    // Это повторное подтверждение того же состояния, а не новое изменение времени.
    // Оставляем текущие RAF-анимацию света и CSS-анимацию циферблата нетронутыми.
    return;
  }
  const angle = (hours / 24) * 360;

  const getLightValues = function(totalHours) {
    const dayHours = ((totalHours % 24) + 24) % 24;
    const smoothDaylight = Math.max(0, Math.sin(((dayHours - 6) / 12) * Math.PI));
    const bell = (hour, center, halfWidth) => {
      const distance = Math.abs(hour - center);
      if (distance >= halfWidth) return 0;
      const x = distance / halfWidth;
      return 1 - x * x * (3 - 2 * x);
    };
    return {
      night: Math.pow(1 - smoothDaylight, 0.9) * 0.48,
      sunset: bell(dayHours, 17.7, 2.2) * 0.72,
      dawn: bell(dayHours, 6.3, 2.2) * 0.68
    };
  };
  const applyLight = function(totalHours) {
    const values = getLightValues(totalHours);
    if (nightLayer) nightLayer.style.opacity = String(values.night);
    if (sunsetLayer) sunsetLayer.style.opacity = String(values.sunset);
    if (dawnLayer) dawnLayer.style.opacity = String(values.dawn);
  };

  if (window.celestialLightAnimationFrame) {
    cancelAnimationFrame(window.celestialLightAnimationFrame);
    window.celestialLightAnimationFrame = 0;
  }
  window.celestialLightAnimationTargetHours = null;
  [nightLayer, sunsetLayer, dawnLayer].forEach(layer => {
    if (layer) layer.style.transition = "none";
  });

  if (!hasPreviousValue) {
    applyLight(hours);
    window.celestialLightAnimationCurrentHours = hours;
    disc.style.transition = "none";
    disc.style.transform = `translateX(-50%) rotate(${angle}deg)`;
    clock.style.opacity = "1";
  } else if (state.status === "playing") {
    // При движении отряда время обновляется часто — свет следует за ним без задержки.
    applyLight(hours);
    window.celestialLightAnimationCurrentHours = hours;
    disc.style.transition = "none";
    disc.style.transform = `translateX(-50%) rotate(${angle}deg)`;
  } else if (deltaHours > 0.001) {
    // При пропуске времени свет проходит весь игровой промежуток плавно.
    // Длительность растёт вместе с количеством часов: короткий отдых не выглядит
    // мгновенным скачком, а полноценный лагерь получает достаточно времени,
    // чтобы рассвет/закат и ночное затемнение воспринимались как единый переход.
    // Это влияет только на визуальную анимацию, не на игровые часы и маршрут.
    const duration = Math.min(6000, Math.max(1800, 1600 + deltaHours * 360));
    const startedAt = performance.now();
    const fromHours = previousHours;
    window.celestialLightAnimationTargetHours = hours;
    window.celestialLightAnimationCurrentHours = fromHours;
    const animateLight = function(timestamp) {
      const progress = Math.min(1, (timestamp - startedAt) / duration);
      const eased = progress * progress * (3 - 2 * progress);
      const currentHours = fromHours + (hours - fromHours) * eased;
      window.celestialLightAnimationCurrentHours = currentHours;
      applyLight(currentHours);
      if (progress < 1) {
        window.celestialLightAnimationFrame = requestAnimationFrame(animateLight);
      } else {
        window.celestialLightAnimationFrame = 0;
        window.celestialLightAnimationTargetHours = null;
        window.celestialLightAnimationCurrentHours = hours;
        applyLight(hours);
      }
    };
    window.celestialLightAnimationFrame = requestAnimationFrame(animateLight);
    disc.style.transition = `transform ${duration}ms cubic-bezier(0.22, 0.72, 0.24, 1)`;
    disc.style.transform = `translateX(-50%) rotate(${angle}deg)`;
  } else {
    applyLight(hours);
    window.celestialLightAnimationCurrentHours = hours;
    disc.style.transform = `translateX(-50%) rotate(${angle}deg)`;
  }

  disc.dataset.gameHours = String(hours);
  disc.dataset.dayHours = String(((hours % 24) + 24) % 24);
};

// Находит расстояние, на котором от выбранной точки накопится заданная
// доля игрового дня. Возвращает maxDistance, если времени на маршруте не хватило.
function getRouteDistanceAtElapsedTime(points, startDistance, elapsedUnits, maxDistance) {
  const start = Math.max(0, Number(startDistance) || 0);
  const max = Math.max(start, Number(maxDistance));
  let remainingUnits = Math.max(0, Number(elapsedUnits) || 0);
  if (remainingUnits <= 0.000001) return start;
  let passed = 0;
  for (let i = 1; i < points.length; i++) {
    const segmentLength = getRouteTravelLength([points[i - 1], points[i]]);
    const segmentStart = passed;
    const segmentEnd = segmentStart + segmentLength;
    const overlapStart = Math.max(start, segmentStart);
    const overlapEnd = Math.min(max, segmentEnd);
    if (overlapEnd > overlapStart + 0.000001) {
      const dailyLimit = getRouteSegmentDailyLimit(points[i]);
      if (dailyLimit > 0) {
        const availableUnits = (overlapEnd - overlapStart) / dailyLimit;
        if (remainingUnits <= availableUnits + 0.000001) {
          return Math.min(overlapEnd, overlapStart + remainingUnits * dailyLimit);
        }
        remainingUnits -= availableUnits;
      }
    }
    passed = segmentEnd;
    if (passed >= max - 0.000001) break;
  }
  return max;
}

// Общее движение маркера. Один дневной переход (8 игровых часов)
// проходит за 30 секунд реального времени.
window.partyPlaybackState = null;
let partyPlaybackFrame = null;
let partyPlaybackDistance = 0;
window.partyPlaybackDistance = partyPlaybackDistance;
let partyPlaybackLastUiStatus = null;

function getPartyPlaybackDistance(state, now) {
  const start = Math.max(0, Number(state.startDistance) || 0);
  if (state.status !== "playing") return start;
  // Скорость движения: 8 игровых часов пути за 30 секунд реального времени.
  // Скрытый переход внутри поселения дополнительно ускорен в 8 раз:
  // игроку не приходится ждать, пока невидимый маркер пересечёт город.
  let remainingUnits = Math.max(0, now - Number(state.startedAt || now)) / 30000;
  const maxDistance = getRouteTravelLength(routePoints);
  let passed = 0;
  for (let i = 1; i < routePoints.length; i++) {
    const point = routePoints[i];
    const segmentLength = getRouteTravelLength([routePoints[i - 1], point]);
    const segmentStart = passed;
    const segmentEnd = segmentStart + segmentLength;
    const overlapStart = Math.max(start, segmentStart);
    const overlapEnd = Math.min(maxDistance, segmentEnd);
    if (overlapEnd > overlapStart + 0.000001) {
      const transit = getRouteSegmentMode(point) === "settlement-count-only" ||
        getRouteSegmentMode(point) === "settlement-zero";
      const dailyLimit = getRouteSegmentDailyLimit(point) * (transit ? 8 : 1);
      if (dailyLimit > 0) {
        const availableUnits = (overlapEnd - overlapStart) / dailyLimit;
        if (remainingUnits <= availableUnits + 0.000001) {
          return Math.min(overlapEnd, overlapStart + remainingUnits * dailyLimit);
        }
        remainingUnits -= availableUnits;
      }
    }
    passed = segmentEnd;
    if (passed >= maxDistance - 0.000001) break;
  }
  return maxDistance;
}

// Делаем расчётную функцию доступной обработчикам Firebase и маркера,
// которые могут выполняться из вложенных областей видимости.
window.getPartyPlaybackDistance = getPartyPlaybackDistance;

// Во время жестов карты Leaflet временно масштабирует/сдвигает слои через CSS.
// В этот момент экранные координаты SVG нельзя безопасно преобразовывать
// обратно в координаты карты: маркер может визуально обгонять линию или отставать.
// После завершения жеста возвращаем точное следование отрисованному SVG-маршруту.
let partyMapMoveTransformActive = false;
let partyMapZoomTransformActive = false;
let partyMapTransformRefreshFrame = null;

function schedulePartyMapTransformRefresh() {
  if (partyMapTransformRefreshFrame !== null) {
    cancelAnimationFrame(partyMapTransformRefreshFrame);
  }
  partyMapTransformRefreshFrame = requestAnimationFrame(() => {
    partyMapTransformRefreshFrame = requestAnimationFrame(() => {
      partyMapTransformRefreshFrame = null;
      if (partyMapMoveTransformActive || partyMapZoomTransformActive) return;
      refreshPartyPlaybackDuringMapMove();
    });
  });
}

// Переводит игровую дистанцию маршрута в точку на фактически нарисованной
// линии. Скорость остаётся рассчитанной по исходному маршруту, а координата
// берётся с визуальной геометрии, чтобы маркер не срезал неровности.
function getPartyPlaybackDisplayPosition(distance) {
  if (!Array.isArray(routePoints) || routePoints.length < 2) return null;

  // Если Leaflet уже отрисовал маршрут, берём координату непосредственно
  // с его SVG path. Это не только меняет угол, но и не позволяет маркеру
  // повторять невидимые на текущем масштабе мелкие неровности исходной линии.
  const entries = getPartyRenderedRouteSegments();
  const entry = getPartyRenderedRouteSegmentAtDistance(entries, Number(distance) || 0);
  if (entry && map && !partyMapMoveTransformActive && !partyMapZoomTransformActive) {
    const progress = Math.max(0, Math.min(1,
      ((Number(distance) || 0) - entry.start) / Math.max(0.000001, entry.end - entry.start)
    ));
    const screenPoint = getPartyRenderedRouteScreenPoint(entry, progress * entry.length);
    const container = map.getContainer();
    const rect = container.getBoundingClientRect();
    if (screenPoint && rect) {
      return map.containerPointToLatLng(L.point(screenPoint.x - rect.left, screenPoint.y - rect.top));
    }
  }

  // Резерв до появления SVG-слоёв (например, сразу после загрузки маршрута).
  const sourceLength = getRouteTravelLength(routePoints);
  const displayPoints = Array.isArray(window.partyVisualRoutePoints) &&
    window.partyVisualRoutePoints.length >= 2
      ? window.partyVisualRoutePoints
      : createRouteDisplayPoints(routePoints, []);
  const displayLength = getRouteTravelLength(displayPoints);
  if (!(sourceLength > 0) || !(displayLength > 0)) {
    return getRoutePointAtDistance(routePoints, distance);
  }
  const progress = Math.max(0, Math.min(1, Number(distance) / sourceLength));
  return getRoutePointAtDistance(displayPoints, progress * displayLength);
}
window.getPartyPlaybackDisplayPosition = getPartyPlaybackDisplayPosition;

let partyBearingGeometryCache = null;

// Берём геометрию непосредственно из SVG-путей, которые Leaflet уже нарисовал.
// Это точнее повторного вызова simplify(): учитываются реальные границы частей
// маршрута, текущий smoothFactor и все экранные упрощения конкретного слоя.
function getPartyRenderedRouteSegments() {
  const layers = Array.isArray(partyPlaybackRouteLineLayers)
    ? partyPlaybackRouteLineLayers : [];
  const cacheIsCurrent = partyBearingGeometryCache &&
    partyBearingGeometryCache.layers === layers &&
    partyBearingGeometryCache.entries.every(entry =>
      entry.layer._path === entry.path &&
      (entry.path.getAttribute("d") || "") === entry.pathData
    );
  if (cacheIsCurrent) return partyBearingGeometryCache.entries;

  const entries = [];
  layers.forEach(layer => {
    const path = layer && layer._path;
    if (!path || typeof path.getTotalLength !== "function" ||
        typeof path.getPointAtLength !== "function") return;
    const start = Number(layer._partyPlaybackStartDistance);
    const end = Number(layer._partyPlaybackEndDistance);
    if (!(end > start)) return;
    const pathData = path.getAttribute("d") || "";
    if (!pathData) return;
    const length = path.getTotalLength();
    if (!(length > 0.01)) return;
    entries.push({ layer, path, start, end, length, pathData });
  });
  entries.sort((a, b) => a.start - b.start || a.end - b.end);
  partyBearingGeometryCache = { layers, entries };
  return entries;
}

function getPartyRenderedRouteSegmentAtDistance(entries, distance) {
  if (!entries.length) return null;
  let low = 0;
  let high = entries.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (entries[mid].end < distance - 0.0001) low = mid + 1;
    else high = mid;
  }
  const candidate = entries[low];
  if (distance >= candidate.start - 0.0001 && distance <= candidate.end + 0.0001) {
    return candidate;
  }
  return null;
}

function getPartyRenderedRouteScreenPoint(entry, pathDistance) {
  if (!entry || !entry.path || !entry.path.ownerSVGElement) return null;
  const localDistance = Math.max(0, Math.min(entry.length, pathDistance));
  const localPoint = entry.path.getPointAtLength(localDistance);
  const svg = entry.path.ownerSVGElement;
  const matrix = typeof entry.path.getScreenCTM === "function"
    ? entry.path.getScreenCTM() : null;
  if (matrix && typeof svg.createSVGPoint === "function") {
    const svgPoint = svg.createSVGPoint();
    svgPoint.x = localPoint.x;
    svgPoint.y = localPoint.y;
    const screenPoint = svgPoint.matrixTransform(matrix);
    return L.point(screenPoint.x, screenPoint.y);
  }
  return L.point(localPoint.x, localPoint.y);
}

let partyBearingScreenGeometryCache = null;

// Рассчитываем касательную по непрерывной геометрии всего видимого маршрута,
// а не по отдельному короткому пунктиру. На дальнем зуме увеличиваем окно
// выборки в экранных пикселях: мелкие колебания, которые визуально уже не
// различимы на линии, не должны заставлять маркер вилять.
function getPartyRenderedRouteBearing(distance) {
  const entries = getPartyRenderedRouteSegments();
  const entry = getPartyRenderedRouteSegmentAtDistance(entries, distance);
  if (!entry) return null;
  const progress = Math.max(0, Math.min(1,
    (distance - entry.start) / Math.max(0.000001, entry.end - entry.start)
  ));
  const centerLength = progress * entry.length;
  const sample = 11;
  const from = getPartyRenderedRouteScreenPoint(entry, centerLength - sample);
  const to = getPartyRenderedRouteScreenPoint(entry, centerLength + sample);
  if (!from || !to || Math.hypot(to.x - from.x, to.y - from.y) < 0.01) return null;
  return { from, to };
}

function getPartyMarkerInitialTurnAngle(now = window.getSynchronizedRouteNow()) {
  if (!partyMarker) return 0;
  const from = Number(partyMarker._partyInitialTurnFrom);
  const to = Number(partyMarker._partyInitialTurnTo);
  const startedAt = Number(partyMarker._partyInitialTurnStartedAt);
  const until = Number(partyMarker._partyInitialTurnUntil);
  if (![from, to, startedAt, until].every(Number.isFinite) || until <= startedAt) {
    return Number(partyMarker._partyBearing) || 0;
  }
  const progress = Math.max(0, Math.min(1, (now - startedAt) / (until - startedAt)));
  return from + (to - from) * progress;
}

function getPartyMarkerRenderedAngle(artwork) {
  if (!artwork) return Number(partyMarker && partyMarker._partyBearing) || 0;
  const transform = getComputedStyle(artwork).transform;
  if (transform && transform !== "none") {
    const values = transform.match(/matrix\(([^)]+)\)/);
    if (values) {
      const parts = values[1].split(",").map(Number);
      if (parts.length >= 2 && parts.slice(0, 2).every(Number.isFinite)) {
        return Math.atan2(parts[1], parts[0]) * 180 / Math.PI;
      }
    }
  }
  return Number(partyMarker && partyMarker._partyBearing) || 0;
}

function setPartyMarkerBearingForDistance(distance, initialTurn = false, preserveInitialTurn = false, immediate = false) {
  if (!partyMarker || !partyMarker._icon || !map || routePoints.length < 2) return;
  const total = getRouteTravelLength(routePoints);
  if (!(total > 0)) return;

  // Направление берём по фактически отображаемой геометрии маршрута.
  let bearing = getPartyRenderedRouteBearing(Number(distance) || 0);
  if (!bearing) {
    const displayPoints = Array.isArray(window.partyVisualRoutePoints) &&
      window.partyVisualRoutePoints.length >= 2
        ? window.partyVisualRoutePoints
        : createRouteDisplayPoints(routePoints, []);
    const displayLength = getRouteTravelLength(displayPoints);
    if (!(displayLength > 0)) return;
    const progress = Math.max(0, Math.min(1, Number(distance) / total));
    const displayDistance = progress * displayLength;
    const before = getRoutePointAtDistance(displayPoints, Math.max(0, displayDistance - 6));
    const after = getRoutePointAtDistance(displayPoints, Math.min(displayLength, displayDistance + 6));
    if (!before || !after) return;
    bearing = { from: map.latLngToContainerPoint(before), to: map.latLngToContainerPoint(after) };
  }

  const dx = bearing.to.x - bearing.from.x;
  const dy = bearing.to.y - bearing.from.y;
  if (Math.hypot(dx, dy) < 0.01) return;

  let angle = Math.atan2(dx, -dy) * 180 / Math.PI;
  const artwork = partyMarker._icon.querySelector("img");
  if (!artwork) return;
  const now = window.getSynchronizedRouteNow();
  const renderedAngle = getPartyMarkerRenderedAngle(artwork);
  const referenceAngle = initialTurn ? renderedAngle : Number(partyMarker._partyBearing);
  if (Number.isFinite(referenceAngle)) {
    while (angle - referenceAngle > 180) angle -= 360;
    while (angle - referenceAngle < -180) angle += 360;
  }

  if (initialTurn) {
    // Чистый запуск: фиксируем реальный текущий угол, затем одним CSS-переходом
    // поворачиваем жетон к касательной нового маршрута ровно за 3000 мс.
    const fromAngle = renderedAngle;
    partyMarker._partyInitialTurnStarted = true;
    partyMarker._partyInitialTurnDistance = Number(distance) || 0;
    partyMarker._partyInitialTurnFrom = fromAngle;
    partyMarker._partyInitialTurnTo = angle;
    partyMarker._partyInitialTurnStartedAt = now;
    partyMarker._partyInitialTurnUntil = now + 3000;
    artwork.style.transition = "opacity 520ms ease-in-out, transform 0ms linear";
    artwork.style.transform = `rotate(${fromAngle}deg)`;
    void artwork.getBoundingClientRect();
    artwork.style.transition = "opacity 520ms ease-in-out, transform 3000ms linear";
    artwork.style.transform = `rotate(${angle}deg)`;
  } else if (!preserveInitialTurn && Number(partyMarker._partyInitialTurnUntil) > now) {
    // Не позволяем обычным обновлениям перебивать трёхсекундный поворот.
    return;
  } else if (preserveInitialTurn && Number(partyMarker._partyInitialTurnUntil) > now) {
    const remaining = Number(partyMarker._partyInitialTurnUntil) - now;
    partyMarker._partyInitialTurnFrom = getPartyMarkerInitialTurnAngle(now);
    partyMarker._partyInitialTurnTo = angle;
    partyMarker._partyInitialTurnStartedAt = now;
    artwork.style.transition = `opacity 520ms ease-in-out, transform ${Math.max(1, remaining)}ms linear`;
    artwork.style.transform = `rotate(${angle}deg)`;
  } else {
    artwork.style.transition = `opacity 520ms ease-in-out, transform ${immediate ? 0 : 180}ms linear`;
    artwork.style.transform = `rotate(${angle}deg)`;
  }
  partyMarker._partyBearing = angle;
}
window.setPartyMarkerBearingForDistance = setPartyMarkerBearingForDistance;

window.startPartyInitialTurnAfterRouteRedraw = function() {
  if (window.routeMode || window.routePendingConfirmation || window.routeEditingConfirmedRoute ||
      !partyMarker || !partyMarker._icon || routePoints.length < 2 ||
      !window.routeAnimationPublished || !window.routePlaybackRouteStartedAt) return;
  const routeStartedAt = Number(window.routePlaybackRouteStartedAt);
  if (Number(partyMarker._partyInitialTurnRouteStartedAt) === routeStartedAt) return;
  const movement = window.partyPlaybackState;
  const movementStart = movement && Number(movement.routeStartedAt) === routeStartedAt
    ? Math.max(0, Number(movement.startDistance) || 0)
    : Math.max(0, Number(window.routePlaybackAnimationStartDistance) || 0);
  window.setPartyMarkerBearingForDistance(movementStart, true);
  partyMarker._partyInitialTurnRouteStartedAt = routeStartedAt;
};

function getTerminalDestinationSettlement() {
  if (!window.routeDestinationCityId) return null;
  const area = (Array.isArray(window.settlementAreas) ? window.settlementAreas : [])
    .find(item => String(item.id) === String(window.routeDestinationCityId));
  if (!area || !area.center) return null;
  const total = getRouteTravelLength(routePoints);
  const transit = getRouteSettlementTransitIntervals(routePoints)
    .find(interval => String(interval.settlementId || '') === String(window.routeDestinationCityId));
  if (!transit) return null;
  return { area, total, transit };
}

function isTerminalSettlementPaused(state) {
  // Не принимаем за прибытие в конечный город старое состояние паузы,
  // оставшееся от предыдущего маршрута (например, при выходе из города).
  // Завершённая пауза должна относиться именно к текущему маршруту.
  if (!state || state.status !== "paused" || !state.terminalSettlementReached) return false;
  const currentRouteStartedAt = Number(window.routePlaybackRouteStartedAt);
  if (!Number.isFinite(currentRouteStartedAt) || currentRouteStartedAt <= 0 ||
      Number(state.routeStartedAt) !== currentRouteStartedAt) return false;
  const destination = getTerminalDestinationSettlement();
  return Boolean(destination && Number(state.startDistance) >= destination.total - 0.001);
}

// Эта проверка вызывается также из type="module"-скрипта,
// где локальные объявления обычного скрипта недоступны напрямую.
window.isTerminalSettlementPaused = isTerminalSettlementPaused;

// Возвращает точное расстояние входа в конечное поселение.
// Для него используется тот же внешний узел маршрута, что и для маски
// визуальной кисти; null означает, что порог ещё не рассчитан.
function getTerminalPartyMarkerHideDistance(routeTransitIntervals = null) {
  const destinationId = window.routeDestinationCityId != null
    ? String(window.routeDestinationCityId) : null;
  if (!destinationId) return null;

  let entryDistance = null;
  for (let i = 1; i < routePoints.length; i++) {
    const point = routePoints[i];
    if (String(point._routeSettlementId || '') === destinationId &&
        (getRouteSegmentMode(point) === 'settlement-count-only' ||
         getRouteSegmentMode(point) === 'settlement-zero')) {
      entryDistance = getRouteTravelLength(routePoints.slice(0, i));
      break;
    }
  }

  const intervals = Array.isArray(routeTransitIntervals)
    ? routeTransitIntervals : getRouteSettlementTransitIntervals(routePoints);
  const matchingTransit = intervals.find(interval =>
    String(interval.settlementId || '') === destinationId
  );
  if (entryDistance === null && matchingTransit) {
    entryDistance = Number(matchingTransit.start);
  }

  const rawVisualHideDistance = window.routeTerminalMarkerHideDistance;
  const visualHideDistance = rawVisualHideDistance == null ? NaN : Number(rawVisualHideDistance);
  if (Number.isFinite(visualHideDistance) && visualHideDistance >= 0) {
    entryDistance = entryDistance === null
      ? visualHideDistance : Math.min(entryDistance, visualHideDistance);
  }
  return Number.isFinite(entryDistance) && entryDistance >= 0 ? entryDistance : null;
}

function getIntermediateSettlementTransitAtDistance(distance, routeTransitIntervals = null) {
  const currentDistance = Math.max(0, Number(distance) || 0);
  const intervals = Array.isArray(routeTransitIntervals)
    ? routeTransitIntervals : getRouteSettlementTransitIntervals(routePoints);
  const intermediateIds = new Set((Array.isArray(window.routeIntermediateCityIds)
    ? window.routeIntermediateCityIds : []).map(id => String(id)));
  return intervals.find(interval => {
    const id = interval && interval.settlementId != null ? String(interval.settlementId) : null;
    if (!id || !intermediateIds.has(id) ||
        (window.routeDestinationCityId != null && id === String(window.routeDestinationCityId))) return false;
    const start = Number(interval.start);
    const end = Number(interval.end);
    // Нулевой интервал — это город, из которого маршрут уже начинается.
    // В нём маркер скрыт до выхода, но повторной автопаузы быть не должно.
    return start > 0.001 && end > start + 0.001 &&
      currentDistance >= start - 0.001 && currentDistance < end - 0.001;
  }) || null;
}

function findNextIntermediateSettlementTransit(startDistance, currentDistance, routeTransitIntervals = null) {
  const start = Math.max(0, Number(startDistance) || 0);
  const current = Math.max(start, Number(currentDistance) || 0);
  const intervals = Array.isArray(routeTransitIntervals)
    ? routeTransitIntervals : getRouteSettlementTransitIntervals(routePoints);
  const intermediateIds = new Set((Array.isArray(window.routeIntermediateCityIds)
    ? window.routeIntermediateCityIds : []).map(id => String(id)));
  return intervals
    .filter(interval => {
      const id = interval && interval.settlementId != null ? String(interval.settlementId) : null;
      if (!id || !intermediateIds.has(id) ||
          (window.routeDestinationCityId != null && id === String(window.routeDestinationCityId))) return false;
      const entry = Number(interval.start);
      const exit = Number(interval.end);
      return entry > 0.001 && exit > entry + 0.001 &&
        start < exit - 0.001 && current >= entry - 0.001;
    })
    .sort((a, b) => Number(a.start) - Number(b.start))[0] || null;
}

function isPartyMarkerInsideSettlementTransit(distance, terminalHideDistance = undefined, routeTransitIntervals = null) {
  const currentDistance = Math.max(0, Number(distance) || 0);
  const intervals = Array.isArray(routeTransitIntervals)
    ? routeTransitIntervals : getRouteSettlementTransitIntervals(routePoints);
  const startTransit = intervals.find(interval =>
    Number(interval.start) <= 0.001 && Number(interval.end) > 0.001 && interval.settlementId
  );
  if (startTransit && currentDistance < Number(startTransit.end) - 0.001) return true;
  if (getIntermediateSettlementTransitAtDistance(currentDistance, intervals)) return true;

  if (terminalHideDistance === undefined) {
    terminalHideDistance = getTerminalPartyMarkerHideDistance(intervals);
  }
  return Number.isFinite(terminalHideDistance) &&
    currentDistance >= terminalHideDistance - 0.001;
}

function setPartyMarkerVisible(visible) {
  window.partyMarkerHiddenForSettlementExit = !visible;
  if (!partyMarker || !partyMarker._icon) return;
  partyMarker._icon.style.transition = "opacity 520ms ease-in-out";
  partyMarker._icon.style.opacity = visible ? "1" : "0";
  partyMarker._icon.style.pointerEvents = visible ? "auto" : "none";
}

// При восстановлении страницы маркер внутри поселения должен быть скрыт
// сразу, без проигрывания обычного перехода прозрачности.
function setPartyMarkerVisibleImmediately(visible) {
  window.partyMarkerHiddenForSettlementExit = !visible;
  if (!partyMarker || !partyMarker._icon) return;
  partyMarker._icon.style.transition = "none";
  partyMarker._icon.style.opacity = visible ? "1" : "0";
  partyMarker._icon.style.pointerEvents = visible ? "auto" : "none";
}

function getPartyPlaybackPositionForDistance(distance) {
  const currentDistance = Math.max(0, Number(distance) || 0);
  const intervals = getRouteSettlementTransitIntervals(routePoints);
  const startTransit = intervals.find(interval =>
    Number(interval.start) <= 0.001 && Number(interval.end) > 0.001 && interval.settlementId
  );
  const destination = getTerminalDestinationSettlement();
  const relevantTransit = [startTransit, destination && destination.transit].filter(Boolean)
    .find(interval => currentDistance >= Number(interval.start) - 0.001 &&
      currentDistance <= Number(interval.end) + 0.001);
  return relevantTransit
    ? getRoutePointAtDistance(routePoints, currentDistance)
    : getPartyPlaybackDisplayPosition(currentDistance);
}

function renderPartyPlaybackState(state) {
  if (!routeLaunchPanel) return;
  const pauseButton = routeLaunchPanel.querySelector("#route-party-pause");
  const playButton = routeLaunchPanel.querySelector("#route-party-play");
  const editButton = routeLaunchPanel.querySelector("#route-party-edit");
  const campButton = routeLaunchPanel.querySelector("#route-party-camp");
  const shortRestButton = routeLaunchPanel.querySelector("#route-party-short-rest");
  const elapsedTimeButton = routeLaunchPanel.querySelector("#route-party-elapsed-time");
  const campSafetySlider = routeLaunchPanel.querySelector("#route-party-camp-safety-slider");
  if (!pauseButton || !playButton) return;
  const playing = state && state.status === "playing";
  const paused = Boolean(state && state.status === "paused");
  const campRequired = Boolean(state && state.campRequired);
  const terminalCityPaused = isTerminalSettlementPaused(state);
  const routeTotal = Array.isArray(routePoints) && routePoints.length >= 2
    ? getRouteTravelLength(routePoints) : 0;
  const reachedRouteEnd = Boolean(state && state.status === "paused" && routeTotal > 0.001 &&
    Number(state.startDistance) >= routeTotal - 0.001);
  const pausedAtIntermediateCity = Boolean(paused && state &&
    state.intermediateSettlementReached && state.intermediateSettlementId != null);
  const pausedMarkerInsideSettlement = Boolean(paused && window.partyMarker &&
    (window.settlementAreas || []).some(area =>
      Array.isArray(area.points) && area.points.length >= 3 &&
      typeof window.pointInSettlement === "function" &&
      window.pointInSettlement(window.partyMarker.getLatLng(), area.points)
    ));
  const pausedInsideSettlement = paused && !pausedAtIntermediateCity &&
    (Boolean(window.partyMarkerHiddenForSettlementExit) || pausedMarkerInsideSettlement);
  if (editButton) editButton.disabled = Boolean(playing || terminalCityPaused || reachedRouteEnd || pausedInsideSettlement);
  pauseButton.classList.toggle("active", !playing);
  pauseButton.setAttribute("aria-pressed", !playing ? "true" : "false");
  playButton.classList.toggle("active", playing);
  playButton.setAttribute("aria-pressed", playing ? "true" : "false");
  pauseButton.disabled = !playing;
  const playUnavailable = playing || campRequired || terminalCityPaused || reachedRouteEnd || routeMarkerAnimations.length > 0;
  playButton.disabled = playUnavailable;
  playButton.classList.toggle("disabled", playUnavailable);
  playButton.setAttribute("aria-disabled", playUnavailable ? "true" : "false");
  const confirmationOpen = Boolean(partyActionConfirmationId || partyActionConfirmationSubmitting);
  // Camp disabled/active/aria state is owned exclusively by syncRouteLaunchControls().
  if (shortRestButton) {
    shortRestButton.disabled = !paused || confirmationOpen;
    shortRestButton.setAttribute("aria-disabled", shortRestButton.disabled ? "true" : "false");
  }
  if (elapsedTimeButton) {
    elapsedTimeButton.disabled = !paused || confirmationOpen;
    elapsedTimeButton.setAttribute("aria-disabled", elapsedTimeButton.disabled ? "true" : "false");
  }
  if (campSafetySlider) {
    campSafetySlider.disabled = !paused;
    campSafetySlider.setAttribute("aria-disabled", campSafetySlider.disabled ? "true" : "false");
  }
  syncRouteLaunchControls();
}

function setPartyMarkerPlaybackSmoothing(enabled) {
  if (!partyMarker || !partyMarker._icon) return;
  // Leaflet по умолчанию округляет координаты маркера до целого пикселя.
  // Во время движения это особенно заметно на дальнем зуме: жетон перескакивает
  // с пикселя на пиксель. Перемещение теперь выполняется по дробным координатам,
  // без CSS-transition, который добавлял запаздывание между кадрами.
  partyMarker._icon.style.transition = "none";
  partyMarker._icon.style.willChange = enabled ? "transform" : "auto";
  partyMarker._icon.style.backfaceVisibility = "hidden";
}

function setPartyMarkerPlaybackPosition(position) {
  if (!partyMarker || !position || !map) return;
  const latlng = L.latLng(position);
  partyMarker._latlng = latlng;
  if (!partyMarker._icon) return;
  // map.latLngToLayerPoint() округляет координату. Здесь используем
  // непрерывную проекцию карты, сохраняя дробные пиксели на любом масштабе.
  const layerPoint = map.project(latlng, map.getZoom()).subtract(map.getPixelOrigin());
  L.DomUtil.setPosition(partyMarker._icon, layerPoint);
}
window.setPartyMarkerPlaybackPosition = setPartyMarkerPlaybackPosition;

function stopPartyPlaybackFrame() {
  if (partyPlaybackFrame !== null) cancelAnimationFrame(partyPlaybackFrame);
  partyPlaybackFrame = null;
}

function tickPartyPlayback() {
  const state = window.partyPlaybackState;
  if (!state || state.status !== "playing") {
    stopPartyPlaybackFrame();
    return;
  }
  if (routeMarkerAnimations.length > 0 || !Array.isArray(routePoints) || routePoints.length < 2) {
    partyPlaybackFrame = requestAnimationFrame(tickPartyPlayback);
    return;
  }
  setPartyMarkerPlaybackSmoothing(true);
  const now = window.getSynchronizedRouteNow();
  const total = getRouteTravelLength(routePoints);
  let distance = Math.min(total, window.getPartyPlaybackDistance(state, now));
  window.updateCelestialClock(state, now);
  const playbackStartDistance = Math.max(0, Number(state.startDistance) || 0);
  const nextRestStop = (Array.isArray(window.routeRestMarkers) ? window.routeRestMarkers : [])
    .filter(marker => marker && marker._partyPlaybackRestStop === true)
    .map(marker => Number(marker._partyPlaybackTokenDistance))
    .filter(restDistance => Number.isFinite(restDistance) &&
      restDistance > playbackStartDistance + 0.02 && restDistance <= distance + 0.02)
    .sort((a, b) => a - b)[0];
  const reachedRestStop = Number.isFinite(nextRestStop);
  if (reachedRestStop) distance = nextRestStop;
  const transitIntervals = getRouteSettlementTransitIntervals(routePoints);

  // После возобновления из города обводка остаётся до фактического выхода
  // за его внешнюю границу. Выходная дистанция хранится в общем состоянии,
  // поэтому это работает и после обновления страницы.
  const pendingExitId = state.intermediateSettlementExitPendingId != null
    ? String(state.intermediateSettlementExitPendingId) : null;
  const pendingExitDistance = Number(state.intermediateSettlementExitDistance);
  if (pendingExitId && Number.isFinite(pendingExitDistance) &&
      distance >= pendingExitDistance + 0.001) {
    const cleared = window._clearedIntermediateSettlementTraces ||
      (window._clearedIntermediateSettlementTraces = new Set());
    const clearKey = String(state.routeStartedAt) + ':' + pendingExitId + ':' + pendingExitDistance.toFixed(3);
    if (!cleared.has(clearKey)) {
      if (typeof window.clearRouteDestinationSettlementTrace === "function") {
        window.clearRouteDestinationSettlementTrace(pendingExitId);
      }
      cleared.add(clearKey);
    }
  }

  // Автопауза на внешнем входе в промежуточный город. Внутренний участок
  // не проигрывается маркером: после Play он появится уже на выходящей линии.
  const intermediateTransit = findNextIntermediateSettlementTransit(
    playbackStartDistance, distance, transitIntervals
  );

  // Дорожные проверки учитывают только время фактического движения маркера.
  // Остановки, отдых, ожидание и пребывание на месте не увеличивают счётчик.
  const baseTravelHours = Math.max(0, Number(state.travelElapsedHours) || 0);
  // Проверяем расписание только до фактически допустимой точки этого кадра.
  // Если кадр перескочил за маркер привала, время после привала нельзя
  // использовать для срабатывания дорожного события до самой остановки.
  const currentTravelHours = baseTravelHours + getRouteTravelTimeUnitsBetweenDistances(
    routePoints, playbackStartDistance, distance
  ) * 8;
  const isTravelEventMaster = Boolean(window.dndFirebase && window.dndFirebase.ready && window.dndFirebase.isGameMaster);
  let travelSchedule = {
    travelEventBlockStartHour: Number(state.travelEventBlockStartHour),
    travelEventChecksCount: Number(state.travelEventChecksCount),
    travelEventCheckIndex: Number(state.travelEventCheckIndex),
    nextTravelEventAtHour: Number(state.nextTravelEventAtHour)
  };
  const scheduleIsValid = Number.isFinite(travelSchedule.travelEventBlockStartHour) &&
    Number.isInteger(travelSchedule.travelEventChecksCount) && travelSchedule.travelEventChecksCount >= 1 &&
    travelSchedule.travelEventChecksCount <= 3 && Number.isInteger(travelSchedule.travelEventCheckIndex) &&
    travelSchedule.travelEventCheckIndex >= 0 && travelSchedule.travelEventCheckIndex < travelSchedule.travelEventChecksCount &&
    Number.isFinite(travelSchedule.nextTravelEventAtHour) && travelSchedule.nextTravelEventAtHour > baseTravelHours + 0.0001;
  if (isTravelEventMaster && !scheduleIsValid && typeof window.createDndTravelSchedule === "function") {
    travelSchedule = window.createDndTravelSchedule(baseTravelHours, state);
    const scheduledState = { ...state, ...travelSchedule };
    window.partyPlaybackState = scheduledState;
    if (typeof window.publishPartyPlaybackState === "function") {
      window.publishPartyPlaybackState({
        status: scheduledState.status, startDistance: scheduledState.startDistance,
        startedAt: scheduledState.startedAt, routeStartedAt: Number(state.routeStartedAt || window.routePlaybackRouteStartedAt) || null,
        campRequired: Boolean(state.campRequired), worldTimeHours: window.getPartyGameTimeHours(state, now),
        travelElapsedHours: baseTravelHours, ...travelSchedule, travelEvent: state.travelEvent || null,
        campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
        restResetDistances: routeRestResetDistances.slice()
      }).catch(error => console.error("Не удалось сохранить расписание дорожных проверок:", error));
    }
    // Обновляем локальную переменную ниже без перезапуска анимации.
    state.travelEventBlockStartHour = travelSchedule.travelEventBlockStartHour;
    state.travelEventChecksCount = travelSchedule.travelEventChecksCount;
    state.travelEventCheckIndex = travelSchedule.travelEventCheckIndex;
    state.nextTravelEventAtHour = travelSchedule.nextTravelEventAtHour;
  }
  const travelEventDue = Number.isFinite(travelSchedule.nextTravelEventAtHour) &&
    currentTravelHours + 0.0001 >= travelSchedule.nextTravelEventAtHour;
  let travelEventDistance = playbackStartDistance;
  if (travelEventDue) {
    const unitsUntilEvent = Math.max(0, travelSchedule.nextTravelEventAtHour - baseTravelHours) / 8;
    if (unitsUntilEvent > 0.000001) {
      let low = playbackStartDistance, high = distance;
      for (let step = 0; step < 34; step++) {
        const middle = (low + high) / 2;
        const units = getRouteTravelTimeUnitsBetweenDistances(routePoints, playbackStartDistance, middle);
        if (units < unitsUntilEvent) low = middle; else high = middle;
      }
      travelEventDistance = high;
    }
  }

  // Проверка дорожного события не может приходиться на точку обязательного
  // привала. Если событие должно было сработать в тот же момент (или за
  // несколько секунд до остановки), сначала останавливаем отряд на привале,
  // а саму проверку переносим на минуту реального движения после него.
  // Это сохраняет проверку, но не позволяет событию и привалу конкурировать
  // за одну и ту же точку/кадр воспроизведения.
  const restTravelElapsedHours = reachedRestStop
    ? baseTravelHours + getRouteTravelTimeUnitsBetweenDistances(
        routePoints, playbackStartDistance, nextRestStop
      ) * 8
    : null;
  const travelEventDeferredForRest = Boolean(isTravelEventMaster && travelEventDue &&
    reachedRestStop && Number.isFinite(restTravelElapsedHours) &&
    travelSchedule.nextTravelEventAtHour <= restTravelElapsedHours + 0.0001 &&
    restTravelElapsedHours - travelSchedule.nextTravelEventAtHour <= 0.05);
  if (travelEventDeferredForRest) {
    travelSchedule.nextTravelEventAtHour = restTravelElapsedHours + (1 / 60);
    state.travelEventBlockStartHour = travelSchedule.travelEventBlockStartHour;
    state.travelEventChecksCount = travelSchedule.travelEventChecksCount;
    state.travelEventCheckIndex = travelSchedule.travelEventCheckIndex;
    state.nextTravelEventAtHour = travelSchedule.nextTravelEventAtHour;
  }

  const intermediateEntryDistance = intermediateTransit ? Math.max(0, Number(intermediateTransit.start) || 0) : Infinity;
  if (isTravelEventMaster && travelEventDue && !travelEventDeferredForRest &&
      travelEventDistance <= intermediateEntryDistance + 0.001 &&
      typeof window.createDndTravelEvent === "function") {
    const travelEvent = window.createDndTravelEvent(now);
    const eventTravelElapsedHours = travelSchedule.nextTravelEventAtHour;
    const eventWorldTimeHours = Math.max(0, Number(state.worldTimeHours) || 0) +
      getRoutePlaybackTimeUnitsBetweenDistances(routePoints, playbackStartDistance, travelEventDistance) * 8;
    const nextSchedule = window.advanceDndTravelSchedule(travelSchedule);
    const nextTravelState = {
      ...state, status: "paused", startDistance: travelEventDistance, startedAt: null,
      campRequired: false, worldTimeHours: eventWorldTimeHours, travelElapsedHours: eventTravelElapsedHours,
      ...nextSchedule, travelEvent: travelEvent
    };
    window.partyPlaybackState = nextTravelState;
    window.applyPartyPlaybackState(nextTravelState);
    if (typeof window.publishPartyPlaybackState === "function") {
      window.publishPartyPlaybackState({
        status: "paused", startDistance: nextTravelState.startDistance, startedAt: null,
        routeStartedAt: Number(state.routeStartedAt || window.routePlaybackRouteStartedAt) || null,
        campRequired: false, worldTimeHours: eventWorldTimeHours, travelElapsedHours: eventTravelElapsedHours,
        ...nextSchedule, travelEvent,
        campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
        restResetDistances: routeRestResetDistances.slice()
      }).catch(error => console.error("Не удалось сохранить дорожное событие:", error));
    }
    return;
  }

  if (intermediateTransit) {
    const cityId = String(intermediateTransit.settlementId);
    const entryDistance = Math.max(0, Number(intermediateTransit.start) || 0);
    const exitDistance = Math.max(entryDistance, Number(intermediateTransit.end) || entryDistance);
    partyPlaybackDistance = window.partyPlaybackDistance = entryDistance;
    const entryPosition = getPartyPlaybackDisplayPosition(entryDistance) ||
      getRoutePointAtDistance(routePoints, entryDistance);
    if (entryPosition && partyMarker) window.setPartyMarkerPlaybackPosition(entryPosition);
    setPartyMarkerVisible(false);
    const cityArea = (window.settlementAreas || []).find(area => String(area.id) === cityId);
    if (cityArea && typeof window.completeRouteSettlementOutline === "function") {
      window.completeRouteSettlementOutline(cityArea);
    }
    const pausedState = {
      ...state,
      status: "paused",
      startDistance: entryDistance,
      startedAt: null,
      routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
      campRequired: false,
      intermediateSettlementReached: true,
      intermediateSettlementId: cityId,
      intermediateSettlementExitDistance: exitDistance,
      intermediateSettlementExitPendingId: null,
      worldTimeHours: window.getPartyGameTimeHours(state, now),
      travelElapsedHours: Number.isFinite(restTravelElapsedHours)
        ? restTravelElapsedHours : currentTravelHours
    };
    window.partyPlaybackState = pausedState;
    renderPartyPlaybackState(pausedState);
    stopPartyPlaybackFrame();
    setPartyMarkerPlaybackSmoothing(false);
    updatePartyPlaybackRouteLine(entryDistance);
    updatePartyPlaybackRouteTokens(entryDistance);
    if (typeof window.publishPartyPlaybackState === "function") {
      window.publishPartyPlaybackState({
        status: "paused",
        startDistance: entryDistance,
        startedAt: null,
        routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
        campRequired: false,
        intermediateSettlementReached: true,
        intermediateSettlementId: cityId,
        intermediateSettlementExitDistance: exitDistance,
        intermediateSettlementExitPendingId: null,
        campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
        worldTimeHours: window.getPartyGameTimeHours(state, now),
        travelElapsedHours: Number.isFinite(restTravelElapsedHours)
          ? restTravelElapsedHours : currentTravelHours,
        restResetDistances: routeRestResetDistances.slice()
      }).catch(error => console.error("Не удалось автоматически остановить отряд у промежуточного города:", error));
    }
    return;
  }

  partyPlaybackDistance = window.partyPlaybackDistance = distance;
  const destination = getTerminalDestinationSettlement();
  const startCityTransit = transitIntervals.find(interval =>
    Number(interval.start) <= 0.001 && Number(interval.end) > 0.001 && interval.settlementId
  );
  if (startCityTransit && distance >= Number(startCityTransit.end) - 0.001) {
    const exitedId = String(startCityTransit.settlementId);
    if (!window.routeStartCityOutlineClearedFor ||
        String(window.routeStartCityOutlineClearedFor) !== exitedId) {
      if (typeof window.clearRouteDestinationSettlementTrace === "function") {
        window.clearRouteDestinationSettlementTrace(exitedId);
      }
      window.routeStartCityOutlineClearedFor = exitedId;
    }
  }
  const markerWasHidden = Boolean(window.partyMarkerHiddenForSettlementExit);
  const terminalHideDistance = getTerminalPartyMarkerHideDistance(transitIntervals);
  const markerShouldBeHidden = isPartyMarkerInsideSettlementTransit(
    distance, terminalHideDistance, transitIntervals
  );
  // Внутренний переход поселения ускорен в 8 раз, а прозрачность жетона
  // плавно меняется 520 мс. Если продолжать двигать жетон после начала
  // исчезновения, он успевает уехать глубоко за видимую кисть. Фиксируем
  // его на самой точке входа на всё время затухания.
  const markerPositionDistance = Number.isFinite(terminalHideDistance) &&
    distance >= terminalHideDistance - 0.001
      ? terminalHideDistance : distance;
  const position = getPartyPlaybackPositionForDistance(markerPositionDistance);
  if (position && partyMarker) window.setPartyMarkerPlaybackPosition(position);
  setPartyMarkerVisible(!markerShouldBeHidden);
  const markerJustAppeared = markerWasHidden && !markerShouldBeHidden && Boolean(partyMarker);
  if (markerJustAppeared) {
    // На выходе из города не показываем жетон с устаревшим углом,
    // оставшимся от центра: сразу направляем его по касательной новой линии.
    partyMarker._partyInitialTurnUntil = 0;
    window.setPartyMarkerBearingForDistance(distance, false, false, true);
  }
  // Обычное сопровождение направления включается после завершения
  // начального трёхсекундного разворота, не задерживая само движение.
  if (!markerJustAppeared &&
      now >= Math.max(Number(state.startedAt || 0), Number(partyMarker && partyMarker._partyInitialTurnUntil) || 0)) {
    window.setPartyMarkerBearingForDistance(distance, false);
  }
  updatePartyPlaybackRouteLine(distance);
  updatePartyPlaybackRouteTokens(distance);
  if (reachedRestStop) {
    const pausedState = {
      ...state,
      status: "paused",
      startDistance: nextRestStop,
      startedAt: null,
      routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
      campRequired: true,
      campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
      worldTimeHours: window.getPartyGameTimeHours(state, now),
      travelElapsedHours: window.getPartyTravelElapsedHours(state, now)
    };
    window.partyPlaybackState = pausedState;
    renderPartyPlaybackState(pausedState);
    stopPartyPlaybackFrame();
    setPartyMarkerPlaybackSmoothing(false);
    if (typeof window.publishPartyPlaybackState === "function") {
      window.publishPartyPlaybackState({
        status: "paused",
        startDistance: nextRestStop,
        startedAt: null,
        routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
        campRequired: true,
        campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
        worldTimeHours: window.getPartyGameTimeHours(state, now),
        travelElapsedHours: window.getPartyTravelElapsedHours(state, now),
        restResetDistances: routeRestResetDistances.slice()
      }).catch(error => console.error("Не удалось автоматически остановить отряд на привале:", error));
    }
    return;
  }
  if (distance >= total - 0.001) {
    const terminalArea = destination && destination.area;
    if (terminalArea && terminalArea.center && partyMarker) {
      if (typeof window.completeRouteSettlementOutline === "function") {
        window.completeRouteSettlementOutline(terminalArea);
      }
      window.setPartyMarkerPlaybackPosition(terminalArea.center);
      setPartyMarkerVisible(false);
      // Убираем все маршрутные артефакты, сохраняя геометрию маршрута
      // в памяти для последующего редактирования/выхода из города.
      clearRouteDrawing();
    }
    const pausedState = {
      ...state, status: "paused", startDistance: total, startedAt: null,
      campRequired: false,
      terminalSettlementReached: Boolean(terminalArea),
      worldTimeHours: window.getPartyGameTimeHours(state, now),
      travelElapsedHours: window.getPartyTravelElapsedHours(state, now)
    };
    window.partyPlaybackState = pausedState;
    partyPlaybackDistance = window.partyPlaybackDistance = total;
    renderPartyPlaybackState(pausedState);
    stopPartyPlaybackFrame();
    setPartyMarkerPlaybackSmoothing(false);
    if (typeof window.publishPartyPlaybackState === "function") {
      window.publishPartyPlaybackState({
        status: "paused", startDistance: total, startedAt: null,
        routeStartedAt: Number(window.routePlaybackRouteStartedAt) || null,
        campRequired: false,
        terminalSettlementReached: Boolean(terminalArea),
        campHoursElapsed: Math.max(0, Number(state.campHoursElapsed) || 0),
        worldTimeHours: window.getPartyGameTimeHours(state, now),
        travelElapsedHours: window.getPartyTravelElapsedHours(state, now),
        restResetDistances: routeRestResetDistances.slice()
      }).catch(error => console.error("Не удалось сохранить прибытие в конечный город:", error));
    }
    return;
  }
  partyPlaybackFrame = requestAnimationFrame(tickPartyPlayback);
}

window.applyPartyPlaybackState = function(state) {
  if (!state || !["playing", "paused"].includes(state.status)) return;
  if (!Number.isFinite(Number(state.travelElapsedHours))) state = { ...state, travelElapsedHours: 0 };
  let restResetDistancesChanged = false;
  let forcedRouteStateChanged = false;
  if (Array.isArray(state.forcedSegments)) {
    const incomingForcedSegments = state.forcedSegments
      .map(segment => ({
        start: Number(segment && segment.start) || 0,
        end: Number(segment && segment.end) || 0,
        startUnits: Math.max(0, Math.min(0.999999, Number(segment && segment.startUnits) || 0)),
        fixed: true
      }))
      .filter(segment => segment.end > segment.start + 0.001);
    forcedRouteStateChanged = incomingForcedSegments.length !== routeForcedSegments.length ||
      incomingForcedSegments.some((segment, index) => {
        const existing = getForcedSegmentDistances(routeForcedSegments[index] || {});
        return Math.abs(segment.start - existing.start) > 0.02 ||
          Math.abs(segment.end - existing.end) > 0.02 ||
          Math.abs(segment.startUnits - existing.startUnits) > 0.001;
      });
    if (forcedRouteStateChanged) routeForcedSegments = incomingForcedSegments;
  }
  if (Number.isFinite(Number(state.forcedMarchStartDistance))) {
    const next = Math.max(0, Number(state.forcedMarchStartDistance) || 0);
    if (Math.abs(next - routeForcedMarchStartDistance) > 0.02) forcedRouteStateChanged = true;
    routeForcedMarchStartDistance = next;
  }
  if (Number.isFinite(Number(state.forcedMarchStartUnits))) {
    const next = Math.max(0, Number(state.forcedMarchStartUnits) || 0);
    if (Math.abs(next - routeForcedMarchStartUnits) > 0.001) forcedRouteStateChanged = true;
    routeForcedMarchStartUnits = next;
  }
  if (Number.isFinite(Number(state.forcedMarchEpochStartDistance))) {
    const next = Math.max(0, Number(state.forcedMarchEpochStartDistance) || 0);
    if (Math.abs(next - routeForcedMarchEpochStartDistance) > 0.02) forcedRouteStateChanged = true;
    routeForcedMarchEpochStartDistance = next;
  }
  if (Number.isFinite(Number(state.restElapsedCarryUnits))) {
    const next = Math.max(0, Math.min(0.999999, Number(state.restElapsedCarryUnits) || 0));
    if (Math.abs(next - routeRestElapsedCarryUnits) > 0.001) forcedRouteStateChanged = true;
    routeRestElapsedCarryUnits = next;
  }
  if (Array.isArray(state.restResetDistances)) {
    const incomingResets = state.restResetDistances
      .map(Number)
      .filter(distance => Number.isFinite(distance) && distance > 0.001)
      .sort((a, b) => a - b)
      .filter((distance, index, values) => index === 0 || distance - values[index - 1] > 0.02);
    restResetDistancesChanged = incomingResets.length !== routeRestResetDistances.length ||
      incomingResets.some((distance, index) => Math.abs(distance - routeRestResetDistances[index]) > 0.02);
    if (restResetDistancesChanged) routeRestResetDistances = incomingResets;
  }
  window.partyPlaybackState = state;
  if (state.travelEvent && typeof window.showDndTravelEventResult === "function") {
    window.showDndTravelEventResult(state.travelEvent);
  } else if (typeof window.closeDndTravelEventOverlay === "function") {
    window.closeDndTravelEventOverlay();
  }
  partyPlaybackDistance = window.partyPlaybackDistance = window.getPartyPlaybackDistance(state, window.getSynchronizedRouteNow());
  window.updateCelestialClock(state, window.getSynchronizedRouteNow());
  renderPartyPlaybackState(state);
  if (state.status === "playing") {
    // Если разворот уже начался при раскрытии линии, не перезапускаем его
    // повторным Firebase-снимком. Иначе запускаем как резервный вариант.
    const initialTurnStarted = Boolean(partyMarker && partyMarker._partyInitialTurnStarted);
    if (!initialTurnStarted) {
      window.setPartyMarkerBearingForDistance(partyPlaybackDistance, true);
    }
    stopPartyPlaybackFrame();
    partyPlaybackFrame = requestAnimationFrame(tickPartyPlayback);
  } else {
    stopPartyPlaybackFrame();
    setPartyMarkerPlaybackSmoothing(false);
    const terminalDestination = isTerminalSettlementPaused(state)
      ? getTerminalDestinationSettlement() : null;
    const position = terminalDestination
      ? terminalDestination.area.center
      : getPartyPlaybackPositionForDistance(partyPlaybackDistance);
    if (position && partyMarker) window.setPartyMarkerPlaybackPosition(position);
    if (terminalDestination) {
      setPartyMarkerVisible(false);
      clearRouteDrawing();
    } else {
      setPartyMarkerVisible(!isPartyMarkerInsideSettlementTransit(partyPlaybackDistance));
    }
    const initialTurnActive = Boolean(partyMarker &&
      Number(partyMarker._partyInitialTurnUntil) > window.getSynchronizedRouteNow());
    if (!initialTurnActive) {
      window.setPartyMarkerBearingForDistance(partyPlaybackDistance, false);
    }
    if (!terminalDestination) {
      updatePartyPlaybackRouteLine(partyPlaybackDistance);
      updatePartyPlaybackRouteTokens(partyPlaybackDistance);
    }
  }
  if ((restResetDistancesChanged || forcedRouteStateChanged) && routeFinished &&
      typeof window.updateRouteLine === "function") {
    window.updateRouteLine(null);
    updatePartyPlaybackRouteTokens(partyPlaybackDistance);
  }
};

// Пересчитывает привалы по накопленному времени каждого участка.
// Смена темпа не меняет уже пройденное время: новый темп действует только
// на сегменты, добавленные после следующего нажатия ЛКМ.
function getNormalRestDistances(totalLength, dailyLimit, routeGeometry = routePoints, initialElapsedUnits = routeRestElapsedCarryUnits) {
  const result = [];
  if (!(totalLength > 0)) return result;

  const transitIntervals = getRouteSettlementTransitIntervals(routeGeometry)
    .map(interval => ({
      start: Math.max(0, Math.min(totalLength, interval.start)),
      end: Math.max(0, Math.min(totalLength, interval.end))
    }))
    .filter(interval => interval.end >= interval.start - 0.001);
  const settlementResetExitDistances = getSettlementDayResetExitDistances(routeGeometry);
  const resetTransitIntervals = transitIntervals.filter(interval =>
    settlementResetExitDistances.some(distance => Math.abs(distance - interval.end) <= 0.05)
  );

  // Обычный проход через город не разрывает игровой день. Граница дневного
  // отсчёта переносится на выход только для поселений, достигнутых форсированным
  // маршем; добровольный лагерь добавляет отдельный сброс ниже.
  const activeIntervals = [];
  let cursor = 0;
  resetTransitIntervals.forEach(interval => {
    if (interval.start > cursor + 0.001) {
      activeIntervals.push({ start: cursor, end: interval.start });
    }
    cursor = Math.max(cursor, interval.end);
  });
  if (cursor < totalLength - 0.001) {
    activeIntervals.push({ start: cursor, end: totalLength });
  }
  if (!activeIntervals.length && totalLength > 0.001) {
    activeIntervals.push({ start: 0, end: totalLength });
  }

  const forcedSegments = routeForcedSegments
    .map(segment => getForcedSegmentDistances(segment))
    .sort((a, b) => a.start - b.start);

  function addRest(distance, intervalEnd) {
    if (distance <= 0.001 || distance > intervalEnd + 0.05) return;
    distance = Math.min(distance, intervalEnd);
    if (!result.length || Math.abs(result[result.length - 1] - distance) > 0.001) {
      result.push(distance);
    }
  }

  function addRegularRests(anchor, end, carryUnits = 0) {
    if (end <= anchor + 0.001) return;
    const carry = Math.max(0, Math.min(0.999999, Number(carryUnits) || 0));
    const totalUnits = getRouteTravelTimeUnitsBetweenDistances(routeGeometry, anchor, end);
    const completedDays = Math.floor(totalUnits + carry + 0.000001);
    for (let day = 1; day <= completedDays; day++) {
      const elapsedForThisRest = day - carry;
      if (elapsedForThisRest <= 0.000001) continue;
      const distance = getRouteDistanceAtElapsedTime(routeGeometry, anchor, elapsedForThisRest, end);
      addRest(distance, end);
    }
  }

  const dayIntervals = [];
  activeIntervals.forEach(interval => {
    const resetCuts = routeRestResetDistances
      .filter(distance => distance > interval.start + 0.001 && distance < interval.end - 0.001)
      .sort((a, b) => a - b);
    let dayStart = interval.start;
    resetCuts.forEach(resetDistance => {
      dayIntervals.push({ start: dayStart, end: resetDistance });
      dayStart = resetDistance;
    });
    dayIntervals.push({ start: dayStart, end: interval.end });
  });

  dayIntervals.forEach(interval => {
    const intervalStart = interval.start;
    const intervalEnd = interval.end;
    if (intervalEnd <= intervalStart + 0.001) return;
    // Carry-in действует только до первого нового привала; выход из поселения
    // начинает новый дневной отсчёт и обнуляет его.
    let pendingCarryUnits = intervalStart <= 0.001
      ? Math.max(0, Math.min(0.999999, Number(initialElapsedUnits) || 0)) : 0;

    let previousAnchor = intervalStart;
    const localForced = forcedSegments.filter(segment =>
      segment.end > intervalStart + 0.001 && segment.start < intervalEnd - 0.001
    );

    localForced.forEach(segment => {
      const forcedStart = Math.max(intervalStart, segment.start);
      const forcedEnd = Math.min(intervalEnd, segment.end);
      if (forcedStart > previousAnchor + 0.001) {
        addRegularRests(previousAnchor, forcedStart, pendingCarryUnits);
      }

      // Само включение форсированного марша не является привалом и не
      // обнуляет дневной прогресс. Разделительная отметка ставится там,
      // где суммарное время от предыдущего привала достигает целого дня.
      // Если сегмент начинается после выхода из поселения, прежний carry
      // уже сброшен самим выходом.
      const carryAtForcedStart = intervalStart <= 0.001 &&
        forcedStart <= segment.start + 0.001
        ? Math.max(0, Math.min(0.999999, Number(segment.startUnits) || 0))
        : 0;
      const forcedTravelUnits = getRouteTravelTimeUnitsBetweenDistances(
        routeGeometry, forcedStart, forcedEnd
      );
      const firstBoundaryUnits = 1 - carryAtForcedStart;
      if (forcedTravelUnits >= firstBoundaryUnits - 0.000001) {
        // Разделительная черта — только визуальная отметка смены режима,
        // не привал: для неё не создаём круг и не останавливаем отряд.
        pendingCarryUnits = 0;

        // Завершённый форсированный марш заканчивается обязательным привалом.
        if (segment.end <= intervalEnd + 0.05 && forcedEnd > forcedStart + 0.001) {
          addRest(forcedEnd, intervalEnd);
        }
      } else {
        // На случай старых/неполных данных: если суточная граница ещё
        // не достигнута, сохраняем остаток времени, а не создаём привал.
        pendingCarryUnits = carryAtForcedStart + forcedTravelUnits;
      }
      previousAnchor = Math.max(previousAnchor, forcedEnd);
    });

    addRegularRests(previousAnchor, intervalEnd, pendingCarryUnits);
  });

  // При входе в поселение отдельный привал на внешней границе не нужен.
  const settlementEntryDistances = transitIntervals.map(interval => interval.start);
  return result
    .filter(distance =>
      !settlementEntryDistances.some(entry => Math.abs(entry - distance) <= 0.05) &&
      !routeRestResetDistances.some(reset => Math.abs(reset - distance) <= 0.05)
    )
    .sort((a, b) => a - b);
}


// Возвращает накопленную долю игрового дня от последнего привала до позиции отряда.
// Обычный проход через город не сбрасывает время; исключение — поселение,
// достигнутое форсированным маршем, для которого сохраняется прежний сброс.
function getRouteElapsedUnitsSinceLastRest(points, currentDistance, carryInUnits = 0) {
  const total = getRouteTravelLength(points);
  const current = Math.max(0, Math.min(total, Number(currentDistance) || 0));
  if (current <= 0.001) return Math.max(0, Math.min(0.999999, Number(carryInUnits) || 0));

  const rests = getNormalRestDistances(total, 0, points, carryInUnits)
    .filter(distance => distance <= current + 0.001);
  const lastRest = rests.length ? rests[rests.length - 1] : null;
  const lastManualReset = routeRestResetDistances
    .filter(distance => distance <= current + 0.001)
    .sort((a, b) => b - a)[0];
  const lastSettlementExit = getSettlementDayResetExitDistances(points)
    .filter(distance => Number.isFinite(distance) && distance <= current + 0.001)
    .sort((a, b) => b - a)[0];

  let anchor = 0;
  let elapsed = Math.max(0, Math.min(0.999999, Number(carryInUnits) || 0));
  if (lastRest !== null && lastRest > anchor + 0.001) {
    anchor = lastRest;
    elapsed = 0;
  }
  if (Number.isFinite(lastManualReset) && lastManualReset > anchor + 0.001) {
    anchor = lastManualReset;
    elapsed = 0;
  }
  if (Number.isFinite(lastSettlementExit) && lastSettlementExit > anchor + 0.001) {
    anchor = lastSettlementExit;
    elapsed = 0;
  }
  elapsed += getRouteTravelTimeUnitsBetweenDistances(points, anchor, current);
  return Math.max(0, Math.min(0.999999, elapsed));
}

// Положение небесного диска задаётся после получения состояния отряда.
// До этого циферблат скрыт, чтобы при перезагрузке не показывалась ложная полночь.

// =====================================
// ОЧИСТКА ЛИНИИ И ПРИВАЛОВ
// =====================================

function clearRouteDrawing() {
  if (routeLine) {
    map.removeLayer(routeLine);
    routeLine = null;
  }

  window.routeRestMarkers.forEach(marker => {
    if (marker && marker._partyPlaybackMask && marker._partyPlaybackMask.parentNode) {
      marker._partyPlaybackMask.parentNode.removeChild(marker._partyPlaybackMask);
    }
    // При предпросмотре длинного маршрута слои пересоздаются часто. Отменяем
    // отложенное появление старых штрихов/засечек, иначе их таймеры копятся
    // после удаления слоя и продолжают просыпаться без полезной работы.
    if (marker && marker._routeDashRevealTimer) {
      clearTimeout(marker._routeDashRevealTimer);
      marker._routeDashRevealTimer = null;
    }
    if (marker && marker._routeTickRevealTimer) {
      clearTimeout(marker._routeTickRevealTimer);
      marker._routeTickRevealTimer = null;
    }
    map.removeLayer(marker);
  });

  window.routeRestMarkers = [];
  partyPlaybackRouteLineLayers = [];
  if (routeEndMarker) {
  map.removeLayer(routeEndMarker);
  routeEndMarker = null;
}
}

// Единая отмена маршрута: вызывается кнопкой и клавишей Escape.
function cancelPartyRoute() {
  const intermediateSnapshot = window.routeEditorOriginIntermediateSnapshot;
  const intermediateCityId = intermediateSnapshot && intermediateSnapshot.cityId != null
    ? String(intermediateSnapshot.cityId) : null;
  const intermediateCityArea = intermediateCityId
    ? (window.settlementAreas || []).find(item => String(item.id) === intermediateCityId)
    : null;
  const terminalSnapshot = window.routeEditorOriginTerminalSnapshot;
  if (terminalSnapshot && terminalSnapshot.cityId != null) {
    if (pendingRouteClickTimer) clearTimeout(pendingRouteClickTimer);
    pendingRouteClickTimer = null;
    pendingRouteClickPosition = null;
    pendingRouteClickPace = null;
    pendingRouteClickSpeedReduced = null;
    stopRouteMarkerAnimation();
    if (typeof window.cancelPendingRouteSettlementTraces === "function") {
      window.cancelPendingRouteSettlementTraces();
    }
    routeFinished = true;
    window.routeEditingConfirmedRoute = false;
    window.routePendingConfirmation = false;
    window.routeMode = false;
    window.routeAnimationPublished = true;
    pendingRouteResumeState = null;
    pendingRoutePlaybackResumeDistance = null;
    routePoints = Array.isArray(terminalSnapshot.routePoints) ? terminalSnapshot.routePoints : [];
    window.routeDestinationCityId = String(terminalSnapshot.cityId);
    window.routeDestinationBoundaryPoint = terminalSnapshot.destinationBoundaryPoint || null;
    window.routeDestinationApproachPoint = terminalSnapshot.destinationApproachPoint || null;
    window.routeIntermediateCityIds = Array.isArray(terminalSnapshot.intermediateCityIds)
      ? terminalSnapshot.intermediateCityIds.slice() : [];
    window.routePlaybackRouteStartedAt = terminalSnapshot.routeStartedAt || null;
    if (terminalSnapshot.playbackState) {
      window.partyPlaybackState = { ...terminalSnapshot.playbackState };
      partyPlaybackDistance = window.partyPlaybackDistance = Number(terminalSnapshot.playbackState.startDistance) ||
        getRouteTravelLength(routePoints);
    }
    clearRouteIntermediateCityOutlines();
    clearRouteDrawing();
    if (window.clearSettlementOutline) window.clearSettlementOutline();
    const area = (window.settlementAreas || []).find(item =>
      String(item.id) === String(terminalSnapshot.cityId)
    );
    if (area) {
      if (partyMarker) window.setPartyMarkerPlaybackPosition(area.center);
      if (typeof window.completeRouteSettlementOutline === "function") {
        window.completeRouteSettlementOutline(area);
      }
    }
    setPartyMarkerVisible(false);
    if (routePanel) routePanel.style.display = "none";
    if (routeLaunchPanel) routeLaunchPanel.style.display = "none";
    map.doubleClickZoom.enable();
    window.routeEditorOriginTerminalSnapshot = null;
    window.routeEditorOriginIntermediateSnapshot = null;
    window.routeStartCityOutlineClearedFor = null;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    console.log("Редактирование выхода отменено: восстановлено состояние города");
    return;
  }
  if (pendingRouteClickTimer) {
    clearTimeout(pendingRouteClickTimer);
  }
  pendingRouteClickTimer = null;
  pendingRouteClickPosition = null;
  pendingRouteClickPace = null;
  pendingRouteClickSpeedReduced = null;

  routeFinished = false;
  window.routeEditingConfirmedRoute = false;
  window.routePendingConfirmation = false;
  window.routeMode = false;
  window.routeAnimationPublished = false;
  pendingRouteResumeState = null;
  pendingRoutePlaybackResumeDistance = null;
  // Накопленное время от последнего привала сохраняется при отмене
  // черновика маршрута: отмена прокладки не является самим привалом.
  map.doubleClickZoom.enable();

  routeForcedMarch = false;
  routeForcedMarchStartDistance = 0;
  routeForcedMarchStartUnits = 0;
  routeForcedMarchEpochStartDistance = 0;
  routeForcedMarchPendingExit = false;
  routeForcedSegments = [];
  routeRestResetDistances = [];
  routePoints = [];
  lastCursorPosition = null;
  if (window.clearRouteDestinationSettlementTrace) {
    const traceIds = new Set([
      ...(Array.isArray(window.routeIntermediateCityIds) ? window.routeIntermediateCityIds : []).map(id => String(id)),
      ...(window.routeDestinationCityId != null ? [String(window.routeDestinationCityId)] : [])
    ]);
    traceIds.forEach(id => window.clearRouteDestinationSettlementTrace(id));
  }
  window.routeDestinationCityId = null;
  window.routeDestinationBoundaryPoint = null;
  window.routeDestinationApproachPoint = null;
  window.routeIntermediateCityIds = [];
  window.routeIntermediateSettlementUndoSnapshots = [];
  clearRouteIntermediateCityOutlines();

  stopRouteMarkerAnimation();
  clearRouteDrawing();
  setPartyMarkerVisible(true);
  if (window.clearSettlementOutline) window.clearSettlementOutline();

  const forcedButton = document.getElementById("route-forced-march");
  if (forcedButton) {
    forcedButton.classList.remove("active");
    forcedButton.setAttribute("aria-pressed", "false");
    forcedButton.disabled = false;
  }

  if (routePanel) {
    routePanel.style.display = "none";
  }
  if (routeLaunchPanel) {
    routeLaunchPanel.style.display = "none";
  }

  if (document.activeElement && document.activeElement.blur) {
    document.activeElement.blur();
  }

  // Отмена редактирования из промежуточного города использует ту же
  // общую очистку маршрута, что и остальные случаи. Отличается только
  // сохранение текущего города: его контур остаётся завершённым, а жетон
  // отряда остаётся скрытым внутри города. Старый маршрут не восстанавливаем.
  if (intermediateCityId) {
    if (intermediateCityArea && intermediateCityArea.center && partyMarker) {
      window.setPartyMarkerPlaybackPosition(intermediateCityArea.center);
    }
    if (intermediateCityArea && typeof window.completeRouteSettlementOutline === "function") {
      window.completeRouteSettlementOutline(intermediateCityArea);
    }
    setPartyMarkerVisibleImmediately(false);
    window.routeEditorOriginIntermediateSnapshot = null;
    window.routeStartCityOutlineClearedFor = null;
  }

  console.log("Прокладка маршрута отменена");
}

// =====================================
// ОБНОВЛЕНИЕ И ОТРИСОВКА МАРШРУТА
// =====================================

// Слои задают строгий порядок: линии < крестики < привалы < флажок.
function ensureRouteMarkerPanes() {
  let restPane = map.getPane("route-rest-pane");
  if (!restPane) restPane = map.createPane("route-rest-pane");
  restPane.style.zIndex = "650";
  restPane.style.overflow = "visible";

  let flagPane = map.getPane("route-flag-pane");
  if (!flagPane) flagPane = map.createPane("route-flag-pane");
  flagPane.style.zIndex = "700";
}

// Объединяем крестики только тогда, когда их экранные области 28x28 px
// действительно пересекаются. Если пересекаются соседние группы, они тоже
// объединяются: A-B и B-C превращаются в одну группу A-B-C.
function getExhaustionMarkerClusters(markers, markerSize = 28, routeGeometry = routePoints) {
  const points = markers.map(item => ({
    item,
    point: map.latLngToContainerPoint(item.position)
  }));
  const parents = points.map((_, index) => index);

  function find(index) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }

  function unite(a, b) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parents[rootB] = rootA;
  }

  // Для одинаковых квадратных значков пересечение есть, пока разница
  // по каждой оси меньше размера значка. Касание по краю не объединяем.
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = Math.abs(points[i].point.x - points[j].point.x);
      const dy = Math.abs(points[i].point.y - points[j].point.y);
      if (dx < markerSize && dy < markerSize) unite(i, j);
    }
  }

  const groups = new Map();
  points.forEach((entry, index) => {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(entry);
  });

  return Array.from(groups.values()).map(group => {
    const items = group.map(entry => entry.item);

    if (items.length === 1) {
      return {
        position: items[0].position,
        count: 1,
        distances: [items[0].distance]
      };
    }

    // Общий крестик ставим в середину группы ПО ДЛИНЕ МАРШРУТА,
    // а не в центр экранного прямоугольника. Центр прямоугольника
    // может оказаться за пределами дуги или изгиба маршрута.
    const centerDistance = items.reduce((sum, item) => sum + item.distance, 0) / items.length;
    const centerPosition = getRoutePointAtDistance(routeGeometry, centerDistance);

    return {
      position: centerPosition || items[Math.floor(items.length / 2)].position,
      count: items.length,
      distances: items.map(item => item.distance)
    };
  });
}

function getExhaustionClusterDisplaySize() {
  const zoom = map && typeof map.getZoom === "function" ? map.getZoom() : -1;
  // На минимальном масштабе объединённый крестик чуть компактнее;
  // остальные размеры сохраняют прежний вид.
  if (zoom <= -1.5) return 36;
  if (zoom <= -0.5) return 46;
  return 56;
}

function getRouteActiveIntervals(points, totalLength) {
  const transit = getRouteSettlementTransitIntervals(points);
  const result = [];
  let cursor = 0;
  transit.forEach(interval => {
    if (interval.start > cursor + 0.001) result.push({ start: cursor, end: interval.start });
    cursor = Math.max(cursor, interval.end);
  });
  if (cursor < totalLength - 0.001) result.push({ start: cursor, end: totalLength });
  if (!result.length && !transit.length && totalLength > 0.001) {
    result.push({ start: 0, end: totalLength });
  }
  return result;
}

function clipIntervalToActiveRoute(start, end, activeIntervals) {
  const pieces = [];
  activeIntervals.forEach(interval => {
    const a = Math.max(start, interval.start);
    const b = Math.min(end, interval.end);
    if (b > a + 0.001) pieces.push({ start: a, end: b });
  });
  return pieces;
}

function isRouteAtPausedIntermediateCityCenter() {
  const snapshot = window.routeEditorOriginIntermediateSnapshot;
  if (!snapshot || snapshot.cityId == null || !Array.isArray(routePoints) || !routePoints.length) return false;
  const last = routePoints[routePoints.length - 1];
  const cityId = String(snapshot.cityId);
  if (String(last._routeSettlementId || '') !== cityId ||
      getRouteSegmentMode(last) !== 'settlement-zero') return false;
  const area = (window.settlementAreas || []).find(item => String(item.id) === cityId);
  return Boolean(area && window.isRouteAtSettlementCenter(last, area));
}

function getLastPointAtSettlementCenter(points) {
  if (!points || !points.length) return null;
  const last = points[points.length - 1];
  const ids = Array.isArray(window.routeIntermediateCityIds) ? window.routeIntermediateCityIds : [];
  const areas = Array.isArray(window.settlementAreas) ? window.settlementAreas : [];
  for (const id of ids) {
    const area = areas.find(item => String(item.id) === String(id));
    if (area && String(last._routeSettlementId || "") === String(id) &&
        getRouteSegmentMode(last) === "settlement-zero" &&
        window.isRouteAtSettlementCenter(last, area)) return area;
  }
  return null;
}

// Контрольная точка «Вернуть» в момент выбора промежуточного поселения.
// Возвращает накопленную длину маршрута на центральной точке последнего
// выбранного поселения, даже если после неё уже построены новые отрезки.
function getLastSettlementCenterCheckpointDistance(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  let passed = 0;
  let checkpoint = null;
  for (let i = 1; i < points.length; i++) {
    const end = points[i];
    if (getRouteSegmentMode(end) === "settlement-zero" && end._routeSettlementId) {
      const area = (window.settlementAreas || []).find(item =>
        String(item.id) === String(end._routeSettlementId)
      );
      if (area && window.isRouteAtSettlementCenter(end, area)) checkpoint = passed;
    }
    getRouteSegmentTerrainParts(points[i - 1], end).forEach(part => {
      passed += part.travelLength;
    });
  }
  return checkpoint;
}

// Вспомогательные функции используются обработчиком промежуточных поселений,
// который находится за пределами initializeParty().
window.getRoutePointsUpToDistance = getRoutePointsUpToDistance;
window.getNormalRestDistances = getNormalRestDistances;
window.getLastSettlementCenterCheckpointDistance = getLastSettlementCenterCheckpointDistance;
window.getRouteSegmentMode = getRouteSegmentMode;
window.getForcedSegmentDistances = getForcedSegmentDistances;

function terminateForcedMarchAtSettlement(outerBoundaryDistance) {
  routeForcedSegments = routeForcedSegments.filter(segment => {
    const recalculated = getForcedSegmentDistances(segment);
    return recalculated.end <= outerBoundaryDistance + 0.001;
  });
  if (!routeForcedMarch) return;
  const forcedTime = getRouteTravelTimeUnitsBetweenDistances(
    routePoints, routeForcedMarchStartDistance, outerBoundaryDistance
  );
  if (routeForcedMarchStartUnits + forcedTime >= 1 - 0.001) {
    routeForcedSegments.push({
      start: routeForcedMarchStartDistance,
      end: outerBoundaryDistance,
      startUnits: routeForcedMarchStartUnits,
      fixed: true
    });
  }
  routeForcedMarch = false;
  routeForcedMarchPendingExit = false;
  routeForcedMarchStartDistance = 0;
  routeForcedMarchStartUnits = 0;
  routeForcedMarchEpochStartDistance = 0;
  const button = document.getElementById("route-forced-march");
  if (button) {
    button.classList.remove("active");
    button.setAttribute("aria-pressed", "false");
  }
}
window.terminateForcedMarchAtSettlement = terminateForcedMarchAtSettlement;

// Строит временный предпросмотр автоматического прохождения через города.
// Для точного совпадения с подтверждением повторно использует тот же обработчик
// добавления точки, но на временной копии маршрута и без побочных обновлений UI.
function getAutomaticSettlementPreview(cursorPosition) {
  if (!cursorPosition || !window.routeMode || !routePoints.length ||
      window.routeDestinationCityId || typeof window.addPartyRoutePoint !== "function") {
    return { points: null, addedIds: [] };
  }

  const originalPoints = routePoints;
  const originalIds = Array.isArray(window.routeIntermediateCityIds)
    ? window.routeIntermediateCityIds.slice() : [];
  const originalLastCursor = lastCursorPosition;
  const originalUpdate = window.updateRouteLine;
  const originalTerminate = window.terminateForcedMarchAtSettlement;
  const originalForcedState = {
    active: routeForcedMarch,
    pendingExit: routeForcedMarchPendingExit,
    startDistance: routeForcedMarchStartDistance,
    startUnits: routeForcedMarchStartUnits,
    epochStartDistance: routeForcedMarchEpochStartDistance,
    segments: routeForcedSegments.slice()
  };

  try {
    routePoints = originalPoints.slice();
    window.routeIntermediateCityIds = originalIds.slice();
    window.updateRouteLine = function() {};
    window.terminateForcedMarchAtSettlement = function() {};
    window.addPartyRoutePoint(cursorPosition);

    const simulatedPoints = routePoints.slice();
    const simulatedIds = window.routeIntermediateCityIds.slice();
    return {
      points: simulatedPoints.length > originalPoints.length
        ? simulatedPoints.slice(originalPoints.length - 1) : null,
      addedIds: simulatedIds.filter(id => !originalIds.some(old => String(old) === String(id)))
    };
  } catch (error) {
    console.warn("Не удалось построить предварительный маршрут через поселение:", error);
    return { points: null, addedIds: [] };
  } finally {
    routePoints = originalPoints;
    window.routeIntermediateCityIds = originalIds;
    routeForcedMarch = originalForcedState.active;
    routeForcedMarchPendingExit = originalForcedState.pendingExit;
    routeForcedMarchStartDistance = originalForcedState.startDistance;
    routeForcedMarchStartUnits = originalForcedState.startUnits;
    routeForcedMarchEpochStartDistance = originalForcedState.epochStartDistance;
    routeForcedSegments = originalForcedState.segments;
    lastCursorPosition = originalLastCursor;
    window.updateRouteLine = originalUpdate;
    window.terminateForcedMarchAtSettlement = originalTerminate;
    if (typeof refreshRouteIntermediateCityOutlines === "function") {
      refreshRouteIntermediateCityOutlines();
    }
  }
}

let routeAutoPreviewBrushLayers = [];
function clearRouteAutoPreviewBrushes() {
  routeAutoPreviewBrushLayers = removeSettlementBrushLayers(routeAutoPreviewBrushLayers);
}

let partyPlaybackRouteLineLayers = [];
let partyPlaybackMaskSequence = 0;

function registerPartyPlaybackRouteLine(layer, startDistance, endDistance) {
  if (!layer || !(endDistance > startDistance)) return;
  layer._partyPlaybackStartDistance = startDistance;
  layer._partyPlaybackEndDistance = endDistance;
  layer._partyPlaybackBaseOpacity = Number(layer.options && layer.options.opacity);
  if (!Number.isFinite(layer._partyPlaybackBaseOpacity)) layer._partyPlaybackBaseOpacity = 1;
  partyPlaybackRouteLineLayers.push(layer);
}

function getPartyPlaybackMarkerScreenCenter() {
  const icon = partyMarker && partyMarker._icon;
  if (!icon || typeof icon.getBoundingClientRect !== "function") return null;
  const rect = icon.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// Находим точку SVG-пути, которая в текущем кадре находится ближе всего
// к центру маркера. Это устраняет рассинхронизацию маски и жетона при pan:
// cut больше не зависит от условной доли длины пунктирного штриха.
function getPartyPathDistanceAtScreenPoint(path, screenPoint) {
  if (!path || !screenPoint || typeof path.getTotalLength !== "function" ||
      typeof path.getPointAtLength !== "function" || typeof path.getScreenCTM !== "function") return null;
  const length = path.getTotalLength();
  const svg = path.ownerSVGElement;
  const matrix = path.getScreenCTM();
  if (!(length > 0.01) || !svg || !matrix || typeof matrix.inverse !== "function") return null;
  let localTarget;
  try {
    const svgPoint = svg.createSVGPoint();
    svgPoint.x = screenPoint.x;
    svgPoint.y = screenPoint.y;
    localTarget = svgPoint.matrixTransform(matrix.inverse());
  } catch (_) {
    return null;
  }
  const distanceSquaredAt = value => {
    const point = path.getPointAtLength(value);
    const dx = point.x - localTarget.x;
    const dy = point.y - localTarget.y;
    return dx * dx + dy * dy;
  };
  const steps = Math.max(8, Math.ceil(length / 1.25));
  let bestIndex = 0;
  let bestSquared = Infinity;
  for (let i = 0; i <= steps; i++) {
    const value = length * i / steps;
    const squared = distanceSquaredAt(value);
    if (squared < bestSquared) {
      bestSquared = squared;
      bestIndex = i;
    }
  }
  let left = length * Math.max(0, bestIndex - 1) / steps;
  let right = length * Math.min(steps, bestIndex + 1) / steps;
  for (let i = 0; i < 8; i++) {
    const oneThird = left + (right - left) / 3;
    const twoThirds = right - (right - left) / 3;
    if (distanceSquaredAt(oneThird) <= distanceSquaredAt(twoThirds)) right = twoThirds;
    else left = oneThird;
  }
  const result = (left + right) / 2;
  const nearestSquared = distanceSquaredAt(result);
  // При сильном расхождении оставляем прежнюю дистанционную оценку как fallback.
  if (nearestSquared > 60 * 60) return null;
  return Math.max(0, Math.min(length, result));
}

function updatePartyPlaybackRouteTokens(distance) {
  if (isTerminalSettlementPaused(window.partyPlaybackState)) {
    clearRouteDrawing();
    return;
  }
  const passedDistance = Number(distance) || 0;
  const layers = Array.isArray(window.routeRestMarkers)
    ? [...window.routeRestMarkers] : [];
  if (routeEndMarker) layers.push(routeEndMarker);
  layers.forEach(layer => {
    const tokenDistance = Number(layer && layer._partyPlaybackTokenDistance);
    if (!Number.isFinite(tokenDistance) || !layer || !map.hasLayer(layer)) return;
    if (passedDistance + 0.02 >= tokenDistance) {
      map.removeLayer(layer);
      layer._partyPlaybackTokenRemoved = true;
    }
  });
}

function updatePartyPlaybackRouteLine(distance) {
  if (isTerminalSettlementPaused(window.partyPlaybackState)) {
    clearRouteDrawing();
    return;
  }
  // Пока строится маршрут, его прозрачные штрихи принадлежат анимации
  // появления. Маска движения не должна менять их opacity или скрывать их.
  // После завершения построения updateRouteLine создаст обычные слои, и тогда
  // можно безопасно применять обрезание пройденной части.
  if (routeMarkerAnimations.length > 0) return;
  if (!Array.isArray(partyPlaybackRouteLineLayers)) return;
  const markerScreenCenter = getPartyPlaybackMarkerScreenCenter();
  partyPlaybackRouteLineLayers.forEach(layer => {
    const path = layer && layer._path;
    if (!path || !path.ownerSVGElement) return;
    const start = Number(layer._partyPlaybackStartDistance);
    const end = Number(layer._partyPlaybackEndDistance);
    if (!(end > start)) return;

    const progress = Math.max(0, Math.min(1, (distance - start) / (end - start)));
    if (progress <= 0) {
      path.removeAttribute("mask");
      path.style.opacity = String(layer._partyPlaybackBaseOpacity);
      if (layer._partyPlaybackMask && layer._partyPlaybackMask.parentNode) {
        layer._partyPlaybackMask.parentNode.removeChild(layer._partyPlaybackMask);
      }
      layer._partyPlaybackMask = null;
      layer._partyPlaybackMaskBasePath = null;
      layer._partyPlaybackMaskHiddenPath = null;
      layer._partyPlaybackMaskSvg = null;
      layer._partyPlaybackPathData = null;
      return;
    }
    if (progress >= 1) {
      path.removeAttribute("mask");
      path.style.opacity = "0";
      if (layer._partyPlaybackMask && layer._partyPlaybackMask.parentNode) {
        layer._partyPlaybackMask.parentNode.removeChild(layer._partyPlaybackMask);
      }
      layer._partyPlaybackMask = null;
      layer._partyPlaybackMaskBasePath = null;
      layer._partyPlaybackMaskHiddenPath = null;
      layer._partyPlaybackMaskSvg = null;
      layer._partyPlaybackPathData = null;
      return;
    }

    const svg = path.ownerSVGElement;
    let mask = layer._partyPlaybackMask;
    let basePath = layer._partyPlaybackMaskBasePath;
    let hiddenPath = layer._partyPlaybackMaskHiddenPath;
    // Leaflet может заменить SVG renderer при перестройке/перемещении слоёв.
    // Старый mask при этом всё ещё имеет parentNode, но уже находится в другом
    // SVG и ссылка url(#id) на новом path не работает — пройденная линия всплывает.
    if (mask && layer._partyPlaybackMaskSvg !== svg) {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      mask = null;
      basePath = null;
      hiddenPath = null;
      layer._partyPlaybackMask = null;
      layer._partyPlaybackMaskBasePath = null;
      layer._partyPlaybackMaskHiddenPath = null;
      layer._partyPlaybackMaskSvg = null;
    }
    if (!mask || !mask.parentNode || !basePath || !hiddenPath) {
      let defs = svg.querySelector("defs");
      if (!defs) {
        defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
        svg.insertBefore(defs, svg.firstChild);
      }
      mask = document.createElementNS("http://www.w3.org/2000/svg", "mask");
      const maskId = "party-playback-mask-" + (++partyPlaybackMaskSequence);
      mask.setAttribute("id", maskId);
      mask.setAttribute("maskUnits", "userSpaceOnUse");
      mask.setAttribute("maskContentUnits", "userSpaceOnUse");
      mask.setAttribute("mask-type", "luminance");
      mask.setAttribute("x", "-100000");
      mask.setAttribute("y", "-100000");
      mask.setAttribute("width", "200000");
      mask.setAttribute("height", "200000");

      // Белая линия сохраняет исходный пунктир видимым. Чёрный отрезок
      // поверх неё скрывает только пройденный префикс, от начала к финишу.
      // Это не переопределяет dashArray самого маршрута и не может «стирать»
      // линию навстречу жетону с противоположного конца.
      basePath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      basePath.setAttribute("fill", "none");
      basePath.setAttribute("stroke", "white");
      basePath.setAttribute("stroke-width", "40");
      basePath.setAttribute("stroke-linecap", "round");
      basePath.setAttribute("stroke-linejoin", "round");

      hiddenPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      hiddenPath.setAttribute("fill", "none");
      hiddenPath.setAttribute("stroke", "black");
      hiddenPath.setAttribute("stroke-width", "40");
      hiddenPath.setAttribute("stroke-linecap", "butt");
      hiddenPath.setAttribute("stroke-linejoin", "round");

      mask.appendChild(basePath);
      mask.appendChild(hiddenPath);
      defs.appendChild(mask);
      path.setAttribute("mask", "url(#" + maskId + ")");
      layer._partyPlaybackMask = mask;
      layer._partyPlaybackMaskBasePath = basePath;
      layer._partyPlaybackMaskHiddenPath = hiddenPath;
      layer._partyPlaybackMaskSvg = svg;
    }
    // Повторно назначаем ссылку на каждом кадре: после перемещения карты
    // Leaflet может перестроить SVG path, сохранив сам объект слоя.
    path.setAttribute("mask", "url(#" + mask.id + ")");

    const pathData = path.getAttribute("d") || "";
    if (layer._partyPlaybackPathData !== pathData) {
      layer._partyPlaybackPathData = pathData;
      layer._partyPlaybackPathLength = typeof path.getTotalLength === "function"
        ? path.getTotalLength() : 0;
    }
    const pathLength = Number(layer._partyPlaybackPathLength) || 0;
    if (!(pathLength > 0.01)) return;

    let hiddenLength = Math.max(0, Math.min(pathLength, pathLength * progress));
    if (markerScreenCenter) {
      const markerAlignedLength = getPartyPathDistanceAtScreenPoint(path, markerScreenCenter);
      if (Number.isFinite(markerAlignedLength)) hiddenLength = markerAlignedLength;
    }
    basePath.setAttribute("d", pathData);
    hiddenPath.setAttribute("d", pathData);
    // Чёрный штрих начинается строго с начала SVG-пути. По мере движения
    // увеличивается только его длина; оставшаяся часть не меняет прозрачность.
    hiddenPath.setAttribute("stroke-dasharray",
      hiddenLength.toFixed(3) + " " + Math.max(0.001, pathLength - hiddenLength).toFixed(3));
    hiddenPath.setAttribute("stroke-dashoffset", "0");
    path.style.opacity = String(layer._partyPlaybackBaseOpacity);
  });
}

function updateRouteLine(cursorPosition = null) {
  if (isTerminalSettlementPaused(window.partyPlaybackState) && !window.routeMode &&
      !window.routePendingConfirmation && !window.routeEditingConfirmedRoute) {
    clearRouteDrawing();
    return;
  }
  // Перерисовка карты не отменяет и не перезапускает анимацию жетонов.
  // Время анимации учитывается при создании каждого нового DOM-элемента.
  ensureRouteMarkerPanes();

  // Для preview используем те же расчёты, что и для зафиксированного маршрута,
  // но ничего не записываем в состояние до клика.
  const pointsToDraw = [...routePoints];
  let automaticPreviewIds = [];
  if (cursorPosition && hasMouse && window.routeMode && routePoints.length > 0) {
    const automaticPreview = getAutomaticSettlementPreview(cursorPosition);
    const previewPath = automaticPreview.points || getRouteSegmentAroundIntermediateCities(
      routePoints[routePoints.length - 1], cursorPosition
    );
    automaticPreviewIds = automaticPreview.addedIds || [];
    if (previewPath && previewPath.length > 1) {
      const previewSegment = previewPath.slice(1);
      previewSegment.forEach(point => window.applyRouteTravelSettings(point));
      pointsToDraw.push(...previewSegment);
    }
  }

  clearRouteDrawing();
  // Все скрытые слои предыдущей отрисовки уже удалены clearRouteDrawing;
  // сбрасываем только их служебные ссылки без лишнего восстановления геометрии.
  if (window.discardRouteLayersForSettlement) {
    window.discardRouteLayersForSettlement();
  }

  // Длины исходных сегментов маршрута считаем один раз. Этот индекс далее
  // используется и для границ темпа, и для определения параметров участка.
  const routePointCumulativeDistances = [0];
  for (let i = 1; i < pointsToDraw.length; i++) {
    routePointCumulativeDistances.push(
      routePointCumulativeDistances[i - 1] +
      getRouteTravelLength([pointsToDraw[i - 1], pointsToDraw[i]])
    );
  }
  const totalLength = routePointCumulativeDistances[routePointCumulativeDistances.length - 1] || 0;

  function findRoutePointIndexAtDistance(distance) {
    let low = 1;
    let high = routePointCumulativeDistances.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (routePointCumulativeDistances[mid] < distance - 0.000001) low = mid + 1;
      else high = mid;
    }
    while (low < pointsToDraw.length &&
           routePointCumulativeDistances[low] - routePointCumulativeDistances[low - 1] <= 0.000001) {
      low++;
    }
    return Math.min(low, pointsToDraw.length - 1);
  }

  const dailyLimit =
    routePaceLimits[routePace] * (routeSpeedReduced ? 0.5 : 1);

  // При включении марша внутри поселения его начало фиксируется на внешнем
  // конце транзитного участка; последующая смена темпа его не перемещает.
  if (routeForcedMarch) {
    if (routeForcedMarchPendingExit) {
      const transitIntervals = getRouteSettlementTransitIntervals(pointsToDraw);
      routeForcedMarchStartDistance = transitIntervals.length
        ? transitIntervals[transitIntervals.length - 1].end
        : totalLength;
      routeForcedMarchEpochStartDistance = routeForcedMarchStartDistance;
      routeForcedMarchStartUnits = 0;
    }
  }

  const restCalculationLength = routeForcedMarch
    ? routeForcedMarchStartDistance
    : totalLength;
  // Маркеры не должны появляться внутри визуальной кисти ни одного
  // выбранного промежуточного города, конечного города или города под курсором.
  const settlementMaskAreas = [];
  const allSettlementAreas = Array.isArray(window.settlementAreas)
    ? window.settlementAreas : [];

  (Array.isArray(window.routeIntermediateCityIds)
    ? window.routeIntermediateCityIds : []).forEach(id => {
      const area = allSettlementAreas.find(item => String(item.id) === String(id));
      if (area && !settlementMaskAreas.some(item => String(item.id) === String(area.id))) {
        settlementMaskAreas.push(area);
      }
    });

  if (window.routeDestinationCityId) {
    const destinationArea = allSettlementAreas.find(
      area => String(area.id) === String(window.routeDestinationCityId)
    );
    if (destinationArea && !settlementMaskAreas.some(
      item => String(item.id) === String(destinationArea.id)
    )) settlementMaskAreas.push(destinationArea);
  } else if (window.routeMode && cursorPosition) {
    const hoveredArea = findSettlementAt(cursorPosition);
    if (hoveredArea && !settlementMaskAreas.some(
      item => String(item.id) === String(hoveredArea.id)
    )) settlementMaskAreas.push(hoveredArea);
  }

  // Города, которые маршрут только предварительно пересекает, получают
  // ту же маску, что и уже выбранные промежуточные поселения. Поэтому
  // предварительная линия не видна внутри внешней визуальной кисти.
  automaticPreviewIds.forEach(id => {
    const area = allSettlementAreas.find(item => String(item.id) === String(id));
    if (area && !settlementMaskAreas.some(
      item => String(item.id) === String(area.id)
    )) settlementMaskAreas.push(area);
  });

  const isMarkerInsideSettlementMask = (position, extraPixels = 0) =>
    !!(window.isRouteMarkerMaskedBySettlement &&
      settlementMaskAreas.some(area =>
        window.isRouteMarkerMaskedBySettlement(position, area, extraPixels)
      ));

  const restGeometry = routeForcedMarch
    ? getRoutePointsUpToDistance(pointsToDraw, restCalculationLength)
    : pointsToDraw;
  let restDistancesToDraw = getNormalRestDistances(
    restCalculationLength,
    dailyLimit,
    restGeometry
  ).filter(distance => {
    const position = getRoutePointAtDistance(pointsToDraw, distance);
    return !position || !isMarkerInsideSettlementMask(position);
  });

  // Подготовим историю завершённых маршей и текущий активный марш.
  const activeRouteIntervals = getRouteActiveIntervals(pointsToDraw, totalLength);
  const forcedVisualSegments = [];
  function addForcedVisualSegment(start, end, active = false, initialElapsedUnits = 0) {
    const safeStart = Math.max(0, start);
    const safeEnd = Math.min(totalLength, end);
    if (safeEnd <= safeStart + 0.001) return;
    const carry = Math.max(0, Math.min(0.999999, Number(initialElapsedUnits) || 0));
    const travelledUnits = getRouteTravelTimeUnitsBetweenDistances(
      pointsToDraw, safeStart, safeEnd
    );
    const elapsedUnits = carry + travelledUnits;
    if (elapsedUnits < 1 - 0.001) return;
    const boundaryDistance = getRouteDistanceAtElapsedTime(
      pointsToDraw, safeStart, 1 - carry, safeEnd
    );
    const exhaustionDistances = [];
    for (let unit = 1.125; unit <= elapsedUnits + 0.000001; unit += 0.125) {
      const unitsAfterStart = unit - carry;
      if (unitsAfterStart <= 0.000001) continue;
      exhaustionDistances.push(getRouteDistanceAtElapsedTime(
        pointsToDraw, safeStart, unitsAfterStart, safeEnd
      ));
    }
    forcedVisualSegments.push({
      start: safeStart,
      end: safeEnd,
      boundaryDistance,
      exhaustionDistances,
      active
    });
  }

  function addForcedVisualSegmentWithRestResets(start, end, active, initialElapsedUnits) {
    const resetCuts = routeRestResetDistances
      .filter(distance => distance > start + 0.001 && distance < end - 0.001)
      .sort((a, b) => a - b);
    let pieceStart = start;
    let carry = initialElapsedUnits;
    resetCuts.forEach(resetDistance => {
      addForcedVisualSegment(pieceStart, resetDistance, active, carry);
      pieceStart = resetDistance;
      carry = 0;
    });
    addForcedVisualSegment(pieceStart, end, active, carry);
  }

  routeForcedSegments
    .map(segment => getForcedSegmentDistances(segment))
    .filter(segment => segment.start < totalLength + 0.01)
    .forEach(segment => {
      clipIntervalToActiveRoute(segment.start, Math.min(segment.end, totalLength), activeRouteIntervals)
        .forEach(piece => addForcedVisualSegmentWithRestResets(
          piece.start,
          piece.end,
          false,
          piece.start <= segment.start + 0.001 ? segment.startUnits : 0
        ));
    });

  if (routeForcedMarch) {
    let carryPending = true;
    clipIntervalToActiveRoute(routeForcedMarchStartDistance, totalLength, activeRouteIntervals)
      .forEach(piece => {
        addForcedVisualSegmentWithRestResets(
          piece.start,
          piece.end,
          true,
          carryPending ? routeForcedMarchStartUnits : 0
        );
        carryPending = false;
      });
  }

  // Разделительная черта обозначает суточную границу форсированного марша,
  // но не является самостоятельным привалом: не рисуем на ней круг и не
  // создаём playback-rest-stop, который автоматически ставил бы отряд на паузу.
  const forcedDividerDistances = forcedVisualSegments.map(segment => segment.boundaryDistance);
  restDistancesToDraw = restDistancesToDraw.filter(distance =>
    !forcedDividerDistances.some(boundary => Math.abs(distance - boundary) <= 0.05)
  );

  const terrainIntervals = getTerrainTravelIntervals(pointsToDraw);
  const protectedDistances = [...restDistancesToDraw];
  terrainIntervals.forEach(interval => {
    protectedDistances.push(interval.start, interval.end);
  });
  forcedVisualSegments.forEach(segment => {
    protectedDistances.push(segment.boundaryDistance, ...segment.exhaustionDistances, segment.end);
  });

  // Вставляем реальные точки привалов и отметок в исходную геометрию.
  const anchoredPoints = getRoutePointsWithDistanceAnchors(
    pointsToDraw,
    protectedDistances
  );

  // ВАЖНО: сначала формируем одну общую сглаженную геометрию всего маршрута,
  // и только затем нарезаем её на анимируемые фрагменты. Иначе каждый короткий
  // фрагмент сглаживается отдельно и на время проявления превращается в прямую.
  const displayRoutePoints = createRouteDisplayPoints(
    pointsToDraw,
    protectedDistances
  );
  // Движение маркера использует ту же геометрию, что и видимая линия:
  // включая скругления, неровности и защищённые точки привалов/рельефа.
  window.partyVisualRoutePoints = displayRoutePoints;

  // Один проход по сглаженной геометрии заранее рассчитывает длину пути и
  // экранное расстояние. Раньше каждый отдельный фрагмент маршрута повторно
  // проходил весь массив точек и заново проверял пересечения с рельефом.
  const displayRouteCumulative = [0];
  const displayScreenSegments = [];
  let displayScreenPassed = 0;
  for (let i = 1; i < displayRoutePoints.length; i++) {
    const startPoint = displayRoutePoints[i - 1];
    const endPoint = displayRoutePoints[i];
    const parts = getRouteSegmentTerrainParts(startPoint, endPoint);
    const rawLength = Math.hypot(endPoint.lat - startPoint.lat, endPoint.lng - startPoint.lng);
    const screenLength = map.latLngToLayerPoint(startPoint).distanceTo(
      map.latLngToLayerPoint(endPoint)
    );
    let segmentTravelLength = 0;
    parts.forEach(part => {
      if (part.travelLength <= 0.000001) return;
      const partScreenLength = part.zeroLength || rawLength <= 0.000001
        ? 0
        : screenLength * (part.t1 - part.t0);
      displayScreenSegments.push({
        travelStart: displayRouteCumulative[i - 1] + segmentTravelLength,
        travelEnd: displayRouteCumulative[i - 1] + segmentTravelLength + part.travelLength,
        screenStart: displayScreenPassed,
        screenEnd: displayScreenPassed + partScreenLength
      });
      segmentTravelLength += part.travelLength;
      displayScreenPassed += partScreenLength;
    });
    displayRouteCumulative.push(displayRouteCumulative[i - 1] + segmentTravelLength);
  }
  const displayRouteLength = displayRouteCumulative[displayRouteCumulative.length - 1] || 0;

  function findCumulativeSegment(cumulative, distance) {
    let low = 1;
    let high = cumulative.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (cumulative[mid] < distance - 0.000001) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function getDisplayPointAtDistance(distance) {
    if (displayRoutePoints.length < 2) return displayRoutePoints[0] || null;
    if (distance >= displayRouteLength) return displayRoutePoints[displayRoutePoints.length - 1];
    let index = Math.max(1, findCumulativeSegment(displayRouteCumulative, Math.max(0, distance)));
    // Пропускаем нулевые соединители поселений так же, как это делает
    // getRoutePointAtDistance: координата берётся с первого реального сегмента.
    while (index < displayRoutePoints.length &&
           displayRouteCumulative[index] - displayRouteCumulative[index - 1] <= 0.000001) {
      index++;
    }
    if (index >= displayRoutePoints.length) return displayRoutePoints[displayRoutePoints.length - 1];
    const segmentStart = displayRouteCumulative[index - 1];
    if (Math.abs(displayRouteCumulative[index] - distance) < 0.000001) {
      return displayRoutePoints[index];
    }
    return getRoutePointAtDistance(
      [displayRoutePoints[index - 1], displayRoutePoints[index]],
      Math.max(0, distance - segmentStart)
    );
  }

  function getDisplayPointsBetweenDistances(startDistance, endDistance) {
    const start = Math.max(0, Math.min(displayRouteLength, startDistance));
    const end = Math.max(start, Math.min(displayRouteLength, endDistance));
    const entries = [];
    let low = 0;
    let high = displayRouteCumulative.length - 1;
    const lowerBound = Math.max(0, start - 0.01);
    while (low < high) {
      const mid = (low + high) >> 1;
      if (displayRouteCumulative[mid] < lowerBound) low = mid + 1;
      else high = mid;
    }
    for (let index = low; index < displayRoutePoints.length &&
         displayRouteCumulative[index] <= end + 0.01; index++) {
      if (displayRouteCumulative[index] >= lowerBound) {
        entries.push({ distance: displayRouteCumulative[index], point: displayRoutePoints[index], order: index });
      }
    }
    entries.push({ distance: start, point: getDisplayPointAtDistance(start), order: displayRoutePoints.length });
    entries.push({ distance: end, point: getDisplayPointAtDistance(end), order: displayRoutePoints.length + 1 });
    entries.sort((a, b) => a.distance - b.distance || a.order - b.order);
    const result = [];
    entries.forEach(entry => {
      if (!entry.point) return;
      const last = result[result.length - 1];
      if (!last || Math.hypot(entry.point.lat - last.lat, entry.point.lng - last.lng) > 0.000001) {
        result.push(entry.point);
      }
    });
    return result;
  }

  function getDisplayScreenDistanceAtDistance(distance) {
    if (!displayScreenSegments.length || distance <= 0) return 0;
    if (distance >= displayRouteLength) return displayScreenPassed;
    let low = 0;
    let high = displayScreenSegments.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (displayScreenSegments[mid].travelEnd < distance - 0.000001) low = mid + 1;
      else high = mid;
    }
    const segment = displayScreenSegments[low];
    const span = segment.travelEnd - segment.travelStart;
    const t = span > 0.000001
      ? Math.max(0, Math.min(1, (distance - segment.travelStart) / span))
      : 0;
    return segment.screenStart + (segment.screenEnd - segment.screenStart) * t;
  }

  // В подтверждённом маршруте шкала жетонов и городских пауз должна
  // использовать ровно ту же сглаженную геометрию, что и рисуемая линия.
  // В режиме предпросмотра геометрию общей анимации не переопределяем.
  if (!cursorPosition && pointsToDraw.length === routePoints.length) {
    syncRouteAnimationGeometry(displayRoutePoints, totalLength, displayRouteLength);
  }

  // Основная линия маршрута.
  // Разделяем маршрут на золотые и чёрные участки.
  // Золотая линия не рисуется там, где должен идти форсированный марш.

  const blackIntervals = forcedVisualSegments
    .map(segment => ({
      start: segment.boundaryDistance,
      end: segment.end
    }))
    .filter(interval => interval.end > interval.start + 0.001)
    .sort((a, b) => a.start - b.start);

  // Объединяем пересекающиеся чёрные участки.
  const mergedBlackIntervals = [];

  blackIntervals.forEach(interval => {
    const previous = mergedBlackIntervals[mergedBlackIntervals.length - 1];

    if (previous && interval.start <= previous.end + 0.001) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      mergedBlackIntervals.push({
        start: interval.start,
        end: interval.end
      });
    }
  });

  // Интервалы труднопроходимой местности в шкале пути.
  const mergedTerrainIntervals = [];
  terrainIntervals.forEach(interval => {
    const previous = mergedTerrainIntervals[mergedTerrainIntervals.length - 1];
    if (previous && interval.start <= previous.end + 0.001) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      mergedTerrainIntervals.push({ start: interval.start, end: interval.end });
    }
  });

  // Красная линия не строится на участках форсированного марша вообще.
  // Не полагаемся на визуальное перекрытие чёрной линией: исключаем
  // пересекающиеся интервалы ещё до создания красных полилиний.
  const terrainRedIntervals = [];
  mergedTerrainIntervals.forEach(terrainInterval => {
    let remaining = [{ start: terrainInterval.start, end: terrainInterval.end }];

    mergedBlackIntervals.forEach(blackInterval => {
      const nextRemaining = [];
      remaining.forEach(part => {
        if (blackInterval.end <= part.start + 0.001 ||
            blackInterval.start >= part.end - 0.001) {
          nextRemaining.push(part);
          return;
        }

        if (blackInterval.start > part.start + 0.001) {
          nextRemaining.push({ start: part.start, end: Math.min(part.end, blackInterval.start) });
        }
        if (blackInterval.end < part.end - 0.001) {
          nextRemaining.push({ start: Math.max(part.start, blackInterval.end), end: part.end });
        }
      });
      remaining = nextRemaining;
    });

    terrainRedIntervals.push(...remaining.filter(part => part.end > part.start + 0.001));
  });

  // Золотая линия прерывается и на форсированном марше, и на труднопроходимой местности.
  const allNonGoldIntervals = [...mergedBlackIntervals, ...mergedTerrainIntervals]
    .sort((a, b) => a.start - b.start);
  const mergedNonGoldIntervals = [];
  allNonGoldIntervals.forEach(interval => {
    const previous = mergedNonGoldIntervals[mergedNonGoldIntervals.length - 1];
    if (previous && interval.start <= previous.end + 0.001) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      mergedNonGoldIntervals.push({ start: interval.start, end: interval.end });
    }
  });

  // При движении мыши отделяем уже зафиксированный маршрут
  // от полупрозрачного предпросмотра.
  const previewIsActive =
    Boolean(cursorPosition && hasMouse && window.routeMode);

  const committedLength = getRouteTravelLength(routePoints);

  // Цвет линии зависит от темпа конкретного зафиксированного участка.
  // Быстрый темп остаётся в золотисто-охристой гамме, чтобы не сливаться
  // с зелёными областями карты.
  function getRoutePaceLineColor(pace) {
    if (pace === "slow") return "#d3a05f";
    if (pace === "fast") return "#c3b879";
    return "#e2b95f";
  }

  // Универсальное создание отрезка маршрута.
  function drawRoutePiece(
    startDistance,
    endDistance,
    color,
    committedOpacity,
    previewOpacity
  ) {
    if (endDistance - startDistance < 0.001) return;

    function addPiece(from, to, opacity) {
      if (to - from < 0.001) return;

      // Делим участок по границам темпа и анимаций. Сами штрихи линии
      // проявляются последовательно от начала каждого отрезка к его концу.
      const boundaries = [from, to];
      // Границы участков с разными темпами обязательны для визуального
      // разделения линии: смена темпа не должна перекрашивать соседние отрезки.
      let pointIndex = findRoutePointIndexAtDistance(from + 0.001);
      for (; pointIndex < pointsToDraw.length; pointIndex++) {
        const paceBoundaryDistance = routePointCumulativeDistances[pointIndex];
        if (paceBoundaryDistance >= to - 0.001) break;
        if (paceBoundaryDistance > from + 0.001) boundaries.push(paceBoundaryDistance);
      }
      routeMarkerAnimations.forEach(animation => {
        if (animation.start > from && animation.start < to) boundaries.push(animation.start);
        if (animation.end > from && animation.end < to) boundaries.push(animation.end);
      });
      boundaries.sort((a, b) => a - b);

      for (let part = 0; part < boundaries.length - 1; part++) {
        const partStart = boundaries[part];
        const partEnd = boundaries[part + 1];
        if (partEnd - partStart < 0.001) continue;

        const midpoint = (partStart + partEnd) / 2;
        const activeAnimation = getRouteMarkerAnimation(midpoint);
        const segmentSettingsPoint = pointsToDraw[findRoutePointIndexAtDistance(midpoint)];
        const segmentPace = getRouteSegmentPace(segmentSettingsPoint);
        const segmentSpeedReduced = getRouteSegmentSpeedReduced(segmentSettingsPoint);
        const segmentColor = color === "#e2b95f"
          ? getRoutePaceLineColor(segmentPace)
          : color;

        // Отдельно рассчитываем экранную геометрию участка. Активная линия
        // будет рисоваться не крупными отрывками, а короткими штрихами.
        const partDisplayStart = totalLength > 0.001
          ? partStart / totalLength * displayRouteLength
          : 0;
        const partDisplayEnd = totalLength > 0.001
          ? partEnd / totalLength * displayRouteLength
          : displayRouteLength;
        const sectionPoints = getDisplayPointsBetweenDistances(
          partDisplayStart,
          partDisplayEnd
        );
        if (sectionPoints.length < 2) continue;

        // sectionPoints уже являются частью общей сглаженной геометрии маршрута.
        // Не сглаживаем их повторно: иначе длина реально рисуемой линии начинает
        // отличаться от геометрии, по которой рассчитываются штрихи и жетоны.
        const partDisplayPoints = sectionPoints;

        const screenEntries = [];
        let partScreenLength = 0;
        partDisplayPoints.forEach((point, index) => {
          const layerPoint = map.latLngToLayerPoint(point);
          if (index > 0 && getRouteSegmentMode(point) !== "settlement-zero") {
            partScreenLength += layerPoint.distanceTo(screenEntries[index - 1].layerPoint);
          }
          screenEntries.push({ point, layerPoint, distance: partScreenLength });
        });

        // Быстрый поиск точки на экранной геометрии. Бинарный поиск важен для
        // длинных кривых: засечки и короткие штрихи больше не сканируют весь путь.
        function getScreenPointAtDistance(targetDistance) {
          if (targetDistance <= 0) return screenEntries[0].layerPoint;
          if (targetDistance >= partScreenLength) return screenEntries[screenEntries.length - 1].layerPoint;
          let low = 1;
          let high = screenEntries.length - 1;
          while (low < high) {
            const mid = (low + high) >> 1;
            if (screenEntries[mid].distance < targetDistance) low = mid + 1;
            else high = mid;
          }
          const previous = screenEntries[low - 1];
          const current = screenEntries[low];
          const segmentLength = current.distance - previous.distance;
          const t = segmentLength > 0.001
            ? (targetDistance - previous.distance) / segmentLength
            : 0;
          return L.point(
            previous.layerPoint.x + (current.layerPoint.x - previous.layerPoint.x) * t,
            previous.layerPoint.y + (current.layerPoint.y - previous.layerPoint.y) * t
          );
        }

        function getScreenLinePoints(startPx, endPx) {
          const points = [getScreenPointAtDistance(startPx)];
          let low = 1;
          let high = screenEntries.length - 1;
          while (low < high) {
            const mid = (low + high) >> 1;
            if (screenEntries[mid].distance <= startPx + 0.01) low = mid + 1;
            else high = mid;
          }
          for (let i = low; i < screenEntries.length && screenEntries[i].distance < endPx - 0.01; i++) {
            points.push(screenEntries[i].layerPoint);
          }
          points.push(getScreenPointAtDistance(endPx));
          return points.map(point => map.layerPointToLatLng(point));
        }

        // Засечки рассчитываются индивидуально в экранных координатах:
        // каждая стоит на самой линии и перпендикулярна её локальной касательной.
        // Слои создаются после соответствующего штриха, поэтому остаются поверх него.
        const tickSpecs = [];
        if (segmentSpeedReduced && partScreenLength > 72) {
          const tickSpacing = 64;
          const tickHalfLength = 4.2;

          for (let tickDistance = tickSpacing / 2;
               tickDistance < partScreenLength - 4;
               tickDistance += tickSpacing) {
            const center = getScreenPointAtDistance(tickDistance);
            const before = getScreenPointAtDistance(Math.max(0, tickDistance - 4));
            const after = getScreenPointAtDistance(Math.min(partScreenLength, tickDistance + 4));
            const dx = after.x - before.x;
            const dy = after.y - before.y;
            const tangentLength = Math.hypot(dx, dy);
            if (tangentLength < 0.001) continue;

            const normalX = -dy / tangentLength;
            const normalY = dx / tangentLength;
            const firstEnd = map.layerPointToLatLng(L.point(
              center.x - normalX * tickHalfLength,
              center.y - normalY * tickHalfLength
            ));
            const secondEnd = map.layerPointToLatLng(L.point(
              center.x + normalX * tickHalfLength,
              center.y + normalY * tickHalfLength
            ));
            const tickPosition = map.layerPointToLatLng(center);
            if (isMarkerInsideSettlementMask(tickPosition, 1)) continue;

            tickSpecs.push({
              points: [firstEnd, secondEnd],
              screenDistance: tickDistance
            });
          }
        }

        function addIndividualSpeedTicks(revealDelayForTick = null) {
          tickSpecs.forEach(spec => {
            const tickLayer = L.polyline(spec.points, {
              color: "#60452f",
              weight: 2.8,
              opacity: revealDelayForTick ? 0 : opacity,
              lineCap: "round",
              lineJoin: "round",
              className: "route-speed-tick",
              interactive: false
            }).addTo(map);
            tickLayer._partyPlaybackTokenDistance = partStart +
              (partEnd - partStart) * (spec.screenDistance / Math.max(0.001, partScreenLength));
            window.routeRestMarkers.push(tickLayer);

            if (revealDelayForTick) {
              const tickDelay = revealDelayForTick(spec);
              const revealTick = function() {
                if (map.hasLayer(tickLayer)) tickLayer.setStyle({ opacity });
              };
              if (tickDelay === null || tickDelay <= 0) revealTick();
              else tickLayer._routeTickRevealTimer = setTimeout(revealTick, tickDelay);
            }
          });
        }

        if (!activeAnimation) {
          const line = L.polyline(partDisplayPoints, {
            color: segmentColor,
            weight: 4.5,
            dashArray: "8, 10",
            opacity: opacity,
            lineCap: "round",
            lineJoin: "round",
            className: "route-line-raised"
          }).addTo(map);
          window.routeRestMarkers.push(line);
          registerPartyPlaybackRouteLine(line, partStart, partEnd);
          addIndividualSpeedTicks();
          continue;
        }

        const globalScreenStart = getDisplayScreenDistanceAtDistance(partDisplayStart);
        const elapsed = window.getSynchronizedRouteNow() - activeAnimation.startedAtEpoch;

        // Экранные штрихи могут отличаться числом при разном зуме, но время
        // каждого штриха определяется его долей от всей длины маршрута.
        const firstDashIndex = Math.max(
          0,
          Math.floor((globalScreenStart - activeAnimation.lineStartScreen) / routeLineDashStep)
        );
        const partGlobalScreenEnd = globalScreenStart + partScreenLength;

        for (let dashIndex = firstDashIndex; ; dashIndex++) {
          const dashGlobalStart = activeAnimation.lineStartScreen + dashIndex * routeLineDashStep;
          if (dashGlobalStart >= partGlobalScreenEnd - 0.01) break;

          const dashGlobalEnd = dashGlobalStart + routeLineDashLength;
          const dashStart = Math.max(0, dashGlobalStart - globalScreenStart);
          const dashEnd = Math.min(partScreenLength, dashGlobalEnd - globalScreenStart);
          if (dashEnd - dashStart < 0.5) continue;

          const dashProgress = Math.max(0, Math.min(1,
            (dashGlobalStart - activeAnimation.lineStartScreen) /
            Math.max(1, activeAnimation.lineEndScreen - activeAnimation.lineStartScreen)
          ));
          // После каждого города время штрихов начинается заново,
          // но геометрия и глобальное положение линии остаются прежними.
          const delay = getRouteAnimationRevealTime(activeAnimation, dashProgress) - elapsed;
          const dashPoints = getScreenLinePoints(dashStart, dashEnd);
          if (dashPoints.length < 2) continue;

          const line = L.polyline(dashPoints, {
            color: segmentColor,
            weight: 4.5,
            opacity: 0,
            lineCap: "round",
            lineJoin: "round",
            // Сначала добавляем путь без класса анимации. Класс будет
            // назначен только после установки индивидуальной задержки.
            className: "route-line-raised"
          }).addTo(map);

          // Каждый SVG-штрих раскрывается индивидуально по общей временной шкале.
          const revealDash = function() {
            if (!map.hasLayer(line)) return;
            line.setStyle({ opacity: opacity });
          };

          if (delay <= 0) {
            revealDash();
          } else {
            const revealTimer = setTimeout(revealDash, delay);
            line._routeDashRevealTimer = revealTimer;
          }
          window.routeRestMarkers.push(line);
          const dashRouteStart = partStart + (partEnd - partStart) * (dashStart / Math.max(0.001, partScreenLength));
          const dashRouteEnd = partStart + (partEnd - partStart) * (dashEnd / Math.max(0.001, partScreenLength));
          registerPartyPlaybackRouteLine(line, dashRouteStart, dashRouteEnd);
        }

        if (tickSpecs.length) {
          addIndividualSpeedTicks(spec => {
            const tickGlobalScreen = globalScreenStart + spec.screenDistance;
            const tickDashIndex = Math.max(0, Math.floor(
              (tickGlobalScreen - activeAnimation.lineStartScreen) / routeLineDashStep
            ));
            const tickDashStart = activeAnimation.lineStartScreen + tickDashIndex * routeLineDashStep;
            const tickDashProgress = Math.max(0, Math.min(1,
              (tickDashStart - activeAnimation.lineStartScreen) /
              Math.max(1, activeAnimation.lineEndScreen - activeAnimation.lineStartScreen)
            ));
            return getRouteAnimationRevealTime(activeAnimation, tickDashProgress) - elapsed;
          });
        }
      }
    }

    if (!previewIsActive) {
      addPiece(startDistance, endDistance, committedOpacity);
      return;
    }

    // Весь отрезок уже зафиксирован.
    if (endDistance <= committedLength + 0.001) {
      addPiece(startDistance, endDistance, committedOpacity);
      return;
    }

    // Весь отрезок относится к предпросмотру.
    if (startDistance >= committedLength - 0.001) {
      addPiece(startDistance, endDistance, previewOpacity);
      return;
    }

    // Отрезок пересекает границу между маршрутом и предпросмотром.
    addPiece(startDistance, committedLength, committedOpacity);
    addPiece(committedLength, endDistance, previewOpacity);
  }

  // Рисуем золотые участки, пропуская все чёрные интервалы.
  let goldStart = 0;

  mergedNonGoldIntervals.forEach(interval => {
    if (interval.start > goldStart + 0.001) {
      drawRoutePiece(
        goldStart,
        interval.start,
        "#e2b95f",
        1.0,
        0.22
      );
    }

    goldStart = Math.max(goldStart, interval.end);
  });

  // Последний золотой участок после всех форсированных маршей.
  if (goldStart < totalLength - 0.001) {
    drawRoutePiece(
      goldStart,
      totalLength,
      "#e2b95f",
      1.0,
      0.22
    );
  }

  // Красная линия внутри труднопроходимой местности, кроме форсированного марша.
  terrainRedIntervals.forEach(interval => {
    drawRoutePiece(
      interval.start,
      interval.end,
      "#b4514b",
      1.0,
      0.22
    );
  });

  // Визуал форсированных маршей остаётся на карте и после их завершения.
  forcedVisualSegments.forEach(segment => {
    const boundaryDistance = segment.boundaryDistance;
    if (boundaryDistance > segment.end + 0.01) return;

    const boundaryPosition = getRoutePointAtDistance(pointsToDraw, boundaryDistance);
    if (!boundaryPosition) return;

    // Чёрная линия после разделительной черты —
    // до привала, которым завершился форсированный марш.
    drawRoutePiece(
      boundaryDistance,
      segment.end,
      "#171717",
      1.0,
      0.26
    );

    // Саму отметку границы не создаём, если она попала в маску города.
    // Чёрная линия марша при этом сохраняется и отдельно обрезается визуально.
    if (isMarkerInsideSettlementMask(boundaryPosition, 16)) return;

    // Направление черты всегда перпендикулярно касательной маршрута.
    const angle = getPerpendicularRouteAngle(pointsToDraw, boundaryDistance);
    const boundaryIsPreview =
      previewIsActive && boundaryDistance > committedLength + 0.001;
    const boundaryAnimationDelay =
      getRouteMarkerAnimationDelay(boundaryDistance);
    const boundaryShouldAnimate = boundaryAnimationDelay !== null;

    // Разделительная отметка компактнее на среднем и минимальном зуме;
    // на максимальном сохраняет исходный размер.
    const boundaryZoomScale = 0.72 + 0.28 * getRouteZoomProgress();
    const boundaryWidth = 30 * boundaryZoomScale;
    const boundaryHeight = 4 * boundaryZoomScale;
    const boundaryIconWidth = boundaryWidth + 2;
    const boundaryIconHeight = boundaryHeight + 2;
    const boundaryIcon = L.divIcon({
      className:
        "route-march-boundary" +
        (boundaryIsPreview ? " route-preview-marker" : ""),
      html: `<div class="route-token-appear" style="width:${boundaryWidth}px;height:${boundaryHeight}px;"><div style="width:${boundaryWidth}px;height:${boundaryHeight}px;background:#e6c77d;border:1px solid #211b16;border-radius:1px;transform:rotate(${angle}deg);box-shadow:1px 2px 4px #000;"></div></div>`,
      iconSize: [boundaryIconWidth, boundaryIconHeight],
      iconAnchor: [boundaryIconWidth / 2, boundaryIconHeight / 2]
    });
    const boundaryMarker = L.marker(boundaryPosition, {
      icon: boundaryIcon,
      interactive: false,
      keyboard: false,
      zIndexOffset: 1100
    }).addTo(map);
    if (boundaryShouldAnimate) animateRouteToken(boundaryMarker, boundaryAnimationDelay, ".route-token-appear");
    boundaryMarker._partyPlaybackTokenDistance = boundaryDistance;
    window.routeRestMarkers.push(boundaryMarker);

    // Крестики истощения — каждые 1/8 игрового дня после первой суточной
    // границы форсированного марша, с учётом темпа каждого участка.
    const exhaustionPositions = segment.exhaustionDistances
      .map(distance => ({
        distance,
        position: getRoutePointAtDistance(pointsToDraw, distance)
      }))
      .filter(item => item.position && !isMarkerInsideSettlementMask(item.position, 28));

    // Если при отдалении карты крестики сблизились, объединяем их.
    const exhaustionClusters = getExhaustionMarkerClusters(
      exhaustionPositions,
      28,
      pointsToDraw
    );

    exhaustionClusters.forEach(cluster => {
      const exhaustionIsPreview =
        previewIsActive &&
        cluster.distances.some(distance => distance > committedLength + 0.001);

      const exhaustionAnimationCandidates = cluster.distances
        .map(distance => ({
          distance,
          delay: getRouteMarkerAnimationDelay(distance)
        }))
        .filter(item => item.delay !== null)
        .sort((a, b) => a.delay - b.delay);
      // Сгруппированный крестик представляет сразу несколько точек.
      // Ждём самую позднюю из них, иначе значок может появиться раньше,
      // чем линия дойдёт до фактического положения всей группы.
      const exhaustionAnimationDelay = exhaustionAnimationCandidates.length
        ? exhaustionAnimationCandidates[exhaustionAnimationCandidates.length - 1].delay
        : null;
      const exhaustionShouldAnimate = exhaustionAnimationDelay !== null;

      const countBadge = cluster.count > 1
        ? `<span class="route-exhaustion-count" style="position:absolute;left:50%;top:50%;min-width:${map.getZoom() <= -1.5 ? 13 : 14}px;height:${map.getZoom() <= -1.5 ? 13 : 14}px;padding:0 ${map.getZoom() <= -1.5 ? 1 : 2}px;box-sizing:border-box;border:1px solid #211b16;border-radius:8px;background:#e6c77d;color:#211b16;font:900 ${map.getZoom() <= -1.5 ? 8 : 9}px/${map.getZoom() <= -1.5 ? 11 : 12}px Arial,sans-serif;text-align:center;white-space:nowrap;box-shadow:0 1px 3px #000;transform:translate(-50%,-50%);">${cluster.count}</span>`
        : "";

      const clusterDisplaySize = cluster.count > 1
        ? getExhaustionClusterDisplaySize()
        : 28;
      const exhaustionIcon = L.divIcon({
        className:
          "route-exhaustion-mark" +
          (exhaustionIsPreview ? " route-preview-marker" : ""),
        html: `<div class="route-token-appear" style="width:${clusterDisplaySize}px;height:${clusterDisplaySize}px;"><div class="route-exhaustion-cluster${cluster.count > 1 ? " route-exhaustion-clustered" : ""}" style="position:relative;display:flex;align-items:center;justify-content:center;width:${clusterDisplaySize}px;height:${clusterDisplaySize}px;"><span class="route-exhaustion-glyph" style="display:inline-block;color:#e18a67;font-size:${cluster.count > 1 ? clusterDisplaySize : 28}px;font-weight:900;line-height:${cluster.count > 1 ? clusterDisplaySize : 28}px;-webkit-text-stroke:1.4px #211b16;paint-order:stroke fill;text-shadow:0px 1px 1px #000,1px 2px 3px #000;">×</span>${countBadge}</div></div>`, 
        iconSize: [clusterDisplaySize, clusterDisplaySize],
        iconAnchor: [clusterDisplaySize / 2, clusterDisplaySize / 2]
      });
      const marker = L.marker(cluster.position, {
        icon: exhaustionIcon,
        interactive: false,
        keyboard: false,
        zIndexOffset: 1100
      }).addTo(map);
      if (exhaustionShouldAnimate) animateRouteToken(marker, exhaustionAnimationDelay, ".route-token-appear");
      marker._partyPlaybackTokenDistance = Math.max(...cluster.distances);
      window.routeRestMarkers.push(marker);
    });
  });

  // Обычные привалы рисуем после всех линий и отметок,
  // чтобы они всегда оставались поверх маршрута.
  restDistancesToDraw.forEach(distance => {
    if (distance > totalLength + 0.01) return;

    const position = getRoutePointAtDistance(pointsToDraw, distance);
    if (!position) return;

    const restIsPreview =
      previewIsActive && distance > committedLength + 0.001;
    const restAnimationDelay = getRouteMarkerAnimationDelay(distance);
    const restShouldAnimate = restAnimationDelay !== null;

    // Жетон немного крупнее при максимальном приближении и компактнее
    // при максимальном отдалении; изменение плавное между крайними зумами.
    const restZoomProgress = getRouteZoomProgress();
    const restMarkerRadius = 7 * (0.92 + 0.14 * restZoomProgress);
    const marker = L.circleMarker(position, {
      pane: "route-rest-pane",
      radius: restMarkerRadius,
      color: "#211b16",
      weight: 2,
      fillColor: isPointInsideTerrain(position) ? "#b4514b" : "#e6c77d",
      fillOpacity: restIsPreview ? 0.72 : 1,
      opacity: restIsPreview ? 0.78 : 1,
      interactive: false,
      className:
        "route-rest-raised" +
        (restIsPreview ? " route-preview-marker" : "")
    }).addTo(map);

    // Явно задаём тень непосредственно SVG-пути привала: это переживает
    // пересоздание CircleMarker и не зависит от порядка CSS-панелей Leaflet.
    const restElement = marker.getElement && marker.getElement();
    if (restElement && restElement.style) {
      restElement.style.setProperty(
        "filter",
        restIsPreview
          ? "drop-shadow(1px 2px 2px rgba(0,0,0,0.68))"
          : "drop-shadow(1px 2px 2px rgba(0,0,0,0.82)) drop-shadow(0px 0px 1px rgba(0,0,0,0.65))",
        "important"
      );
    }

    if (restShouldAnimate) animateRouteToken(marker, restAnimationDelay);

    // Привал находится в отдельном слое выше крестиков.
    marker.bringToFront();
    marker._partyPlaybackTokenDistance = distance;
    marker._partyPlaybackRestStop = true;
    window.routeRestMarkers.push(marker);
  });

  // Флажок конечной точки.
  if (routeFinished && routePoints.length >= 2 && !window.routeDestinationCityId) {
    const endPoint = routePoints[routePoints.length - 1];
    const routeEndDistance = getRouteTravelLength(routePoints);
    const flagAnimation = getRouteMarkerAnimation(routeEndDistance);
    const flagAnimationDelay = flagAnimation
      ? getRouteMarkerAnimationDelay(routeEndDistance)
      : null;
    const flagAnimationElapsed = flagAnimation
      ? performance.now() - flagAnimation.startedAt
      : Infinity;
    const flagAnimationDuration = 520;
    const flagShouldAnimate = Boolean(
      flagAnimation &&
      flagAnimationDelay > -flagAnimationDuration
    );
    // При отдалении карты флаг сохраняет почти максимальный размер
    // (от 95% до 100%), чтобы не теряться среди остальных элементов.
    const flagZoom = map.getZoom();
    const flagScale = Math.max(0.95, Math.min(1, 0.95 + ((flagZoom + 2) / 2) * 0.05));
    const flagWidth = 60 * flagScale;
    const flagHeight = 55 * flagScale;
    // В PNG древко заканчивается примерно на x=41.9%, y=89.5%.
    // Привязываем именно этот пиксель к координате конечной точки маршрута.
    const flagAnchorX = flagWidth * 0.419;
    const flagAnchorY = flagHeight * 0.895;
    const flagIcon = L.divIcon({
      className: "route-end-flag",
      html: `<div class="route-token-appear" style="width:${flagWidth}px;height:${flagHeight}px;"><img src="assets/extracted/route-end-flag.png" alt="" style="display:block;width:100%;height:100%;object-fit:fill;"></div>`,
      iconSize: [flagWidth, flagHeight],
      iconAnchor: [flagAnchorX, flagAnchorY]
    });
    routeEndMarker = L.marker(endPoint, {
      pane: "route-flag-pane",
      icon: flagIcon,
      interactive: false,
      keyboard: false,
      zIndexOffset: 1200
    }).addTo(map);
    routeEndMarker._partyPlaybackTokenDistance = routeEndDistance;
    if (flagShouldAnimate) animateRouteToken(routeEndMarker, flagAnimationDelay, ".route-token-appear");
  }

  // Информация в панели.
  if (routePanel) {
    document.getElementById("route-daily-limit").textContent =
      (dailyLimit * KM_PER_PIXEL).toFixed(1) + " км";
    document.getElementById("route-distance").textContent =
      (getRouteLength(pointsToDraw) * KM_PER_PIXEL).toFixed(1) + " км";

    const completedDays = routeForcedMarch
      ? getNormalRestDistances(routeForcedMarchStartDistance, dailyLimit,
          getRoutePointsUpToDistance(routePoints, routeForcedMarchStartDistance)).length
      : getNormalRestDistances(totalLength, dailyLimit, routePoints).length;
    document.getElementById("route-days").textContent = completedDays + " дн.";

    // Подтвердить можно только после явного завершения маршрута:
    // одиночный клик по городу лишь добавляет промежуточное поселение.
    routeConfirmButton.disabled = !routeFinished;
    updateRouteTravelSettingsControls();

    const forcedButton = document.getElementById("route-forced-march");
    if (forcedButton) {
      forcedButton.disabled = routeFinished || window.routePendingConfirmation;
    }

    document.getElementById("route-undo").disabled = routePoints.length <= 1 ||
      isRouteAtPausedIntermediateCityCenter();
  }

  // Сначала применяем маску наведённого/конечного поселения.
  if (window.routeDestinationCityId) {
    const destinationArea = allSettlementAreas.find(
      area => String(area.id) === String(window.routeDestinationCityId)
    );
    if (destinationArea && window.hideRouteDashesInsideSettlement) {
      window.hideRouteDashesInsideSettlement(destinationArea);
    }
  } else if (window.routeMode && cursorPosition && window.previewSettlementAt) {
    window.previewSettlementAt(cursorPosition);
  }

  // Дополнительно подсвечиваем города, через которые маршрут пройдёт
  // автоматически. Эти контуры существуют только в предпросмотре и исчезают
  // либо пересчитываются при следующем движении курсора.
  clearRouteAutoPreviewBrushes();
  if (automaticPreviewIds.length) {
    automaticPreviewIds.forEach(id => {
      const area = allSettlementAreas.find(item => String(item.id) === String(id));
      if (!area) return;
      routeAutoPreviewBrushLayers.push(...createSettlementDryBrushLayers(area, 0.76));
    });
  }

  // Затем накладываем маски выбранных поселений и городов,
  // которые маршрут только предварительно пересекает.
  // Линия физически проходит через них, но не отображается внутри
  // визуальной кисти; жетоны отфильтрованы по тем же областям выше.
  if (window.hideRouteDashesInsideSettlement) {
    const maskedAreas = settlementMaskAreas;
    maskedAreas.forEach(area => {
      window.hideRouteDashesInsideSettlement(area, true);
    });
  }

  // После перестроения подтверждённого маршрута восстанавливаем уже
  // пройденную часть линии, если отряд находится на паузе или в пути.
  if (!window.routeMode && !window.routePendingConfirmation &&
      window.partyPlaybackState && window.partyPlaybackState.routeStartedAt &&
      Number(window.partyPlaybackState.routeStartedAt) === Number(window.routePlaybackRouteStartedAt)) {
    updatePartyPlaybackRouteLine(
      window.getPartyPlaybackDistance(window.partyPlaybackState, window.getSynchronizedRouteNow())
    );
  }
  // Геометрия текущего маршрута и SVG-штрихи уже созданы — теперь касательная
  // вычисляется по правильной линии и запускается единственный начальный поворот.
  window.startPartyInitialTurnAfterRouteRedraw();

  console.log("Длина маршрута:", Math.round(totalLength));
}

// Доступ к перерисовке из обработчиков, находящихся во вложенной области.
window.updateRouteLine = updateRouteLine;

// Применение подтверждённого маршрута, полученного из Firebase.
// Эта функция вызывается одинаково на всех подключённых клиентах.
window.applySynchronizedPartyRoute = function(data) {
  if (!data || !Array.isArray(data.points) || data.points.length < 2) return;
  stopRouteMarkerAnimation();
  routePace = data.pace || "normal";
  routeSpeedReduced = Boolean(data.speedReduced);
  routePoints = data.points.map((point, index) => {
    const routePoint = L.latLng(Number(point.lat), Number(point.lng));
    if (index > 0 && point.segmentMode) {
      setRouteSegmentMode(routePoint, point.segmentMode, point.settlementId || null);
    }
    if (index > 0) {
      window.applyRouteTravelSettings(
        routePoint,
        point.segmentPace || routePace,
        point.segmentSpeedReduced !== undefined ? point.segmentSpeedReduced : routeSpeedReduced
      );
    }
    return routePoint;
  });
  routeRestElapsedCarryUnits = Math.max(0, Math.min(0.999999, Number(data.restElapsedCarryUnits) || 0));
  routeRestResetDistances = Array.isArray(data.restResetDistances)
    ? data.restResetDistances.map(Number).filter(distance => Number.isFinite(distance) && distance > 0.001).sort((a, b) => a - b)
    : [];
  routeForcedMarch = Boolean(data.forcedMarch);
  routeForcedMarchStartDistance = Number(data.forcedMarchStartDistance) || 0;
  routeForcedMarchStartUnits = Number(data.forcedMarchStartUnits) || 0;
  routeForcedMarchEpochStartDistance = Number(data.forcedMarchEpochStartDistance) || 0;
  routeForcedMarchPendingExit = Boolean(data.forcedMarchPendingExit);
  const legacyDailyLimit = routePaceLimits[routePace] * (routeSpeedReduced ? 0.5 : 1);
  routeForcedSegments = (Array.isArray(data.forcedSegments) ? data.forcedSegments : [])
    .map(segment => {
      const distances = getForcedSegmentDistances(segment, legacyDailyLimit);
      return {
        start: distances.start,
        end: distances.end,
        startUnits: distances.startUnits,
        fixed: true
      };
    });
  routeFinished = true;
  window.routeMode = false;
  window.routeEditingConfirmedRoute = false;
  window.routeAnimationPublished = true;
  window.routePlaybackRouteStartedAt = Number(data.startedAt) || null;
  window.routePlaybackAnimationStartDistance = 0;
  window.routePendingConfirmation = false;
  window.routeDestinationCityId = data.destinationSettlementId || null;
  // Сбрасываем порог прошлого маршрута; новый точный порог будет рассчитан
  // ниже по фактической точке контакта с видимой кистью.
  window.routeTerminalMarkerHideDistance = null;
  window.routeDestinationBoundaryPoint = data.destinationBoundaryPoint
    ? L.latLng(data.destinationBoundaryPoint.lat, data.destinationBoundaryPoint.lng) : null;
  window.routeDestinationApproachPoint = data.destinationApproachPoint
    ? L.latLng(data.destinationApproachPoint.lat, data.destinationApproachPoint.lng) : null;
  window.routeIntermediateCityIds = Array.isArray(data.intermediateSettlementIds)
    ? data.intermediateSettlementIds.map(id => String(id)) : [];
  // Локальный снимок города, из которого отряд начал новый маршрут,
  // нужен для отмены редактора после подтверждения этого маршрута.
  // Подтверждение приходит обратно через Firebase как синхронизированный
  // маршрут; не теряем снимок, если начало нового маршрута совпадает
  // с городом, где отряд уже находился до прокладки.
  const keepTerminalEditorOrigin = Boolean(
    window.routeEditorOriginTerminalSnapshot &&
    window.routeEditorOriginTerminalSnapshot.cityId != null &&
    window.routeStartSettlementId != null &&
    String(window.routeEditorOriginTerminalSnapshot.cityId) === String(window.routeStartSettlementId)
  );
  if (!keepTerminalEditorOrigin) {
    window.routeEditorOriginTerminalSnapshot = null;
    window.routeEditorOriginIntermediateSnapshot = null;
  }
  window.routeStartCityOutlineClearedFor = null;
  if (partyMarker) setPartyMarkerVisible(!isPartyMarkerInsideSettlementTransit(0));
  // Убираем статичные обводки выбранных промежуточных городов.
  // Они должны появляться только как анимация, когда линия маршрута
  // действительно доходит до соответствующей точки входа.
  clearRouteIntermediateCityOutlines();
  // После подтверждения не рисуем статичные контуры заранее: каждый город
  // появится только в момент анимационного касания границы маршрутом.
  if (window.settlementAreasLoaded && typeof refreshRouteIntermediateCityOutlines === "function") {
    refreshRouteIntermediateCityOutlines();
  }
  lastCursorPosition = null;

  if (routePanel) routePanel.style.display = "none";
  createRouteLaunchPanel();
  routeLaunchPanel.style.display = "block";
  map.doubleClickZoom.enable();
  // Не доводим обводку конечного города до статичного состояния здесь:
  // она должна запускаться из waitForRouteRevealThenTraceSettlements,
  // когда анимация линии маршрута действительно достигает видимой границы.
  if (window.clearSettlementOutline) window.clearSettlementOutline();

  const total = getRouteTravelLength(routePoints);
  const rawAnimationStartIndex = Number(data.animationStartIndex);
  const animationStartIndex = Number.isFinite(rawAnimationStartIndex)
    ? Math.max(0, Math.min(routePoints.length, Math.floor(rawAnimationStartIndex))) : 0;
  const fallbackAnimationStartDistance = animationStartIndex >= routePoints.length
    ? total
    : getRouteTravelLength(routePoints.slice(0, Math.max(1, animationStartIndex + 1)));
  const suppliedAnimationStartDistance = Number(data.animationStartDistance);
  const animationStartDistance = Number.isFinite(suppliedAnimationStartDistance)
    ? Math.max(0, Math.min(total, suppliedAnimationStartDistance))
    : fallbackAnimationStartDistance;
  if (total - animationStartDistance > 0.001) {
    beginRouteMarkerAnimation(
      animationStartDistance,
      total,
      Number(data.startedAt) > 0 ? Number(data.startedAt) : null,
      Number(data.durationMs) > 0 ? Number(data.durationMs) : null
    );
  }
  // Начальный разворот запускается после updateRouteLine(): только тогда
  // экранная геометрия уже принадлежит новому маршруту, а не предыдущему.
  window.routePlaybackAnimationStartDistance = animationStartDistance;
  lastConfirmedRoutePointSnapshot = routePoints.map((point, index) => ({
    lat: Number(point.lat),
    lng: Number(point.lng),
    segmentMode: index > 0 ? getRouteSegmentMode(point) : "normal",
    settlementId: point._routeSettlementId || null,
    ...getRoutePointTravelSettingsSnapshot(point, index)
  }));
  // Перерисовка выполняется вызывающей стороной после подготовки
  // остановок на обводку промежуточных городов.
  console.log("Получен общий маршрут:", data);
};

// Если Firebase успел прислать маршрут до объявления этой функции,
// забираем его из общего window-хранилища. Локальные переменные ES-модуля
// недоступны из этого обычного скрипта.
if (window.pendingSharedRouteData) {
  const pendingData = window.pendingSharedRouteData;
  delete window.pendingSharedRouteData;
  window.applySynchronizedPartyRoute(pendingData);
  if ((Array.isArray(pendingData.intermediateSettlementIds) && pendingData.intermediateSettlementIds.length) || pendingData.destinationSettlementId) {
    waitForRouteRevealThenTraceSettlements(pendingData);
  }
  window.updateRouteLine(null);
  const movementToRestore = pendingData.movement ||
    window.pendingSharedPartyMovement || window.partyPlaybackState;
  if (movementToRestore && typeof window.applyPartyPlaybackState === "function" &&
      Number(movementToRestore.routeStartedAt) === Number(window.routePlaybackRouteStartedAt)) {
    window.applyPartyPlaybackState(movementToRestore);
    window.pendingSharedPartyMovement = null;
  }
  if (pendingData.restoreStaticSettlementOutlines) {
    requestAnimationFrame(() => {
      if (typeof window.restoreStaticSettlementOutlinesAfterReload === "function") {
        window.restoreStaticSettlementOutlinesAfterReload(movementToRestore);
      }
    });
  }
}

// =====================================
// ДОБАВЛЕНИЕ ТОЧКИ МАРШРУТА
// =====================================

// Находит первое пересечение строящегося участка с фактической границей
// ещё не выбранного поселения. Проверяем именно area.points, а не внешнюю
// сухую кисть: она остаётся только визуальной обводкой.
function findFirstAutomaticSettlementCrossing(path, excludedSettlementId = null) {
  if (!Array.isArray(path) || path.length < 2) return null;
  const selectedIds = new Set((Array.isArray(window.routeIntermediateCityIds)
    ? window.routeIntermediateCityIds : []).map(id => String(id)));
  const areas = (Array.isArray(window.settlementAreas) ? window.settlementAreas : [])
    .filter(area => area && area.id != null && !selectedIds.has(String(area.id)) &&
      (excludedSettlementId == null || String(area.id) !== String(excludedSettlementId)) &&
      Array.isArray(area.points) && area.points.length >= 3);

  let best = null;
  for (let segmentIndex = 1; segmentIndex < path.length; segmentIndex++) {
    const start = path[segmentIndex - 1];
    const end = path[segmentIndex];
    if (!start || !end) continue;
    const a = map.latLngToLayerPoint(start);
    const b = map.latLngToLayerPoint(end);
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    if (rx * rx + ry * ry < 0.0001) continue;

    for (const area of areas) {
      if (pointInSettlement(start, area.points)) continue;
      let firstT = Infinity;
      let firstPoint = null;
      for (let edge = 0; edge < area.points.length; edge++) {
        const p1 = map.latLngToLayerPoint(area.points[edge]);
        const p2 = map.latLngToLayerPoint(area.points[(edge + 1) % area.points.length]);
        const sx = p2.x - p1.x;
        const sy = p2.y - p1.y;
        const denominator = rx * sy - ry * sx;
        if (Math.abs(denominator) < 0.000001) continue;
        const qx = p1.x - a.x;
        const qy = p1.y - a.y;
        const t = (qx * sy - qy * sx) / denominator;
        const u = (qx * ry - qy * rx) / denominator;
        if (t <= 0.00001 || t > 1.000001 || u < -0.000001 || u > 1.000001 || t >= firstT) continue;
        firstT = t;
        firstPoint = map.layerPointToLatLng(L.point(a.x + rx * t, a.y + ry * t));
      }
      if (!firstPoint) continue;
      if (!best || segmentIndex < best.segmentIndex ||
          (segmentIndex === best.segmentIndex && firstT < best.t) ||
          (segmentIndex === best.segmentIndex && Math.abs(firstT - best.t) < 0.000001 &&
            polygonArea(area.points) < polygonArea(best.area.points))) {
        best = { area, point: firstPoint, segmentIndex, t: firstT };
      }
    }
    // Первый сегмент пути, на котором есть поселение, всегда ближе
    // последующих сегментов; дальше искать нужно только для выбора между ними.
    if (best && best.segmentIndex === segmentIndex) break;
  }
  return best;
}

window.addPartyRoutePoint = function(
  latlng,
  automaticDepth = 0,
  segmentPace = routePace,
  segmentSpeedReduced = routeSpeedReduced
) {
  if (window.routeEditingConfirmedRoute) {
    routeFinished = false;
    window.routeEditingConfirmedRoute = false;
    window.routePendingConfirmation = false;
    if (window.routeDestinationCityId) {
      window.routeDestinationCityId = null;
      window.routeDestinationBoundaryPoint = null;
      window.routeDestinationApproachPoint = null;
      if (window.clearSettlementOutline) window.clearSettlementOutline();
    }
  }
  if (automaticDepth > 20) {
    console.warn("Автоматическое добавление поселений остановлено: слишком много пересечений.");
    return false;
  }
  const previousPoint = routePoints[routePoints.length - 1];
  const segment = previousPoint
    ? getRouteSegmentAroundIntermediateCities(previousPoint, latlng)
    : [latlng];

  if (!segment || segment.length < 2) {
    console.warn("Не удалось построить обход промежуточного города.");
    return false;
  }

  // Если прямая или обходной участок пересекает фактическую границу
  // нового поселения, автоматически выполняем ту же операцию, что и
  // одиночный клик по его обводке: подводим маршрут к центру и продолжаем.
  const crossing = findFirstAutomaticSettlementCrossing(segment);
  if (crossing) {
    const id = String(crossing.area.id);
    const wasSelected = (window.routeIntermediateCityIds || [])
      .some(existingId => String(existingId) === id);
    activateIntermediateRouteCity(crossing.area, crossing.point, segmentPace, segmentSpeedReduced);
    const isSelected = (window.routeIntermediateCityIds || [])
      .some(existingId => String(existingId) === id);
    if (!wasSelected && isSelected) {
      return window.addPartyRoutePoint(
        latlng, automaticDepth + 1, segmentPace, segmentSpeedReduced
      );
    }
    // Если центр поселения не задан или добавить его не удалось,
    // не прокладываем маршрут сквозь город молча.
    return false;
  }

  // Нажатие ЛКМ фиксирует весь новый путь до выбранной точки с текущими
  // настройками. Все ранее добавленные точки сохраняют свои параметры.
  const committedSegment = segment.slice(1);
  committedSegment.forEach(point => window.applyRouteTravelSettings(
    point, segmentPace, segmentSpeedReduced
  ));
  routePoints.push(...committedSegment);

  if (routeForcedMarch && routeForcedMarchPendingExit && !getLastPointAtSettlementCenter(routePoints)) {
    routeForcedMarchPendingExit = false;
    routeForcedMarchEpochStartDistance = getLastSettlementTransitEndDistance(routePoints);
    window.routeForcedMarchStartDistance = window.routeForcedMarchEpochStartDistance;
    routeForcedMarchStartUnits = 0;
  }

  lastCursorPosition = null;
  updateRouteLine(null, true);
  console.log("Точки маршрута:", routePoints);
  return true;
};

// =====================================
// ОБРАБОТКА КЛИКОВ И ЗАВЕРШЕНИЕ МАРШРУТА
// =====================================

// Завершение построения маршрута
function finishPartyRoute(latlng) {
  const previousLength = getRouteLength(routePoints);

  // Финальный участок также прокладывается в обход уже выбранных
  // промежуточных городов. Сам конечный город в этот список не входит.
  const lastPoint = routePoints[routePoints.length - 1];
  if (
    !lastPoint ||
    map.latLngToContainerPoint(lastPoint)
      .distanceTo(map.latLngToContainerPoint(latlng)) > (window.routeDestinationCityId ? 0.05 : 3)
  ) {
    if (!window.routeDestinationCityId) {
      if (!window.addPartyRoutePoint(latlng)) return;
    } else {
      const finalSegment = lastPoint
        ? getRouteSegmentAroundIntermediateCities(lastPoint, latlng)
        : [latlng];
      if (!finalSegment || finalSegment.length < 2) {
        console.warn("Не удалось построить финальный участок маршрута.");
        return;
      }
      const committedFinalSegment = finalSegment.slice(1);
      committedFinalSegment.forEach(point => window.applyRouteTravelSettings(point));
      routePoints.push(...committedFinalSegment);
      if (routeForcedMarch && routeForcedMarchPendingExit && !getLastPointAtSettlementCenter(routePoints)) {
        routeForcedMarchPendingExit = false;
        routeForcedMarchEpochStartDistance = getLastSettlementTransitEndDistance(routePoints);
        routeForcedMarchStartDistance = routeForcedMarchEpochStartDistance;
        routeForcedMarchStartUnits = 0;
      }
    }
  }

  // Маршрут должен содержать хотя бы одну линию
  if (routePoints.length < 2) {
    
    console.log("Для завершения маршрута нужна хотя бы одна точка");
    return;
  }

  // До подтверждения маршрут остаётся статичным предпросмотром.
  routeFinished = true;
  window.routeEditingConfirmedRoute = false;
  window.routeMode = false;
  window.routePendingConfirmation = true;

  lastCursorPosition = null;

  // Не включаем двойной клик для приближения до подтверждения или отмены.
  // Иначе завершающий двойной клик сам же успевает приблизить карту.
  map.doubleClickZoom.disable();

  updateRouteLine(null, true);

  // Завершение у города повторно обрезает только конечное поселение,
  // сохраняя маски промежуточных городов, уже применённые updateRouteLine.
  // Без preserveExisting=false функция восстанавливала исходную геометрию
  // всех линий и тем самым показывала их внутри предыдущих поселений.
  if (window.routeDestinationCityId) {
    const destinationArea = (Array.isArray(window.settlementAreas) ? window.settlementAreas : [])
      .find(area => String(area.id) === String(window.routeDestinationCityId));
    if (destinationArea) hideRouteDashesInsideSettlement(destinationArea, true);
  }

  console.log("Маршрут завершён:", routePoints);
}

// Перед выбором конечного поселения последовательно добавляем все
// ещё не выбранные поселения, которые маршрут пересечёт по пути к нему.
// Само целевое поселение исключаем: оно будет обработано отдельно как
// промежуточное (одиночный клик) или конечное (двойной клик).
function addInterveningSettlementsBeforeTarget(
  targetArea, targetPoint, segmentPace = routePace,
  segmentSpeedReduced = routeSpeedReduced
) {
  if (!targetArea || !targetPoint) return;
  for (let pass = 0; pass < 20; pass++) {
    const lastPoint = routePoints[routePoints.length - 1];
    if (!lastPoint) return;
    const candidatePath = getRouteSegmentAroundIntermediateCities(lastPoint, targetPoint);
    if (!candidatePath || candidatePath.length < 2) return;
    const crossing = findFirstAutomaticSettlementCrossing(candidatePath, targetArea.id);
    if (!crossing) return;
    const beforeCount = routePoints.length;
    activateIntermediateRouteCity(
      crossing.area, crossing.point, segmentPace, segmentSpeedReduced
    );
    if (routePoints.length <= beforeCount) return;
  }
}

// Обработка одиночного и двойного клика
window.handlePartyRouteClick = function(latlng) {
  if (!window.routeMode || (routeFinished && !window.routeEditingConfirmedRoute)) return;
  const clickPace = routePace;
  const clickSpeedReduced = routeSpeedReduced;
  if (window.routeEditingConfirmedRoute) {
    routeFinished = false;
    window.routeEditingConfirmedRoute = false;
    window.routePendingConfirmation = false;
    if (window.routeDestinationCityId) {
      window.routeDestinationCityId = null;
      window.routeDestinationBoundaryPoint = null;
      window.routeDestinationApproachPoint = null;
      if (window.clearSettlementOutline) window.clearSettlementOutline();
    }
  }

  const clickedArea = findSettlementAt(latlng);
  

  // Если ожидается одиночный клик, второй клик рядом завершает маршрут.
  if (pendingRouteClickTimer) {
    const firstPoint = map.latLngToContainerPoint(pendingRouteClickPosition);
    const secondPoint = map.latLngToContainerPoint(latlng);
    const distance = firstPoint.distanceTo(secondPoint);

    if (distance <= 30) {
      clearTimeout(pendingRouteClickTimer);
      pendingRouteClickTimer = null;
      pendingRouteClickPosition = null;
      pendingRouteClickPace = null;
      pendingRouteClickSpeedReduced = null;

      // Двойной клик по городу — прежний способ завершить маршрут у города.
      if (clickedArea && routePoints.length > 0) {
        addInterveningSettlementsBeforeTarget(
          clickedArea, latlng, clickPace, clickSpeedReduced
        );
        const approachPoint = routePoints[routePoints.length - 1];
        const boundary = findNearestSettlementBoundaryPoint(
          approachPoint,
          clickedArea.points
        );

        if (boundary) {
          // Если город уже был отмечен промежуточным, теперь он становится
          // конечным: его больше нельзя обходить как препятствие.
          window.routeIntermediateCityIds = (
            Array.isArray(window.routeIntermediateCityIds)
              ? window.routeIntermediateCityIds : []
          ).filter(id => String(id) !== String(clickedArea.id));
          refreshRouteIntermediateCityOutlines();

          window.routeDestinationCityId = clickedArea.id;
          window.routeDestinationBoundaryPoint = boundary.point;
          window.routeDestinationApproachPoint = approachPoint;

          // Конечный город получает тот же трёхэтапный хвост, что и
          // промежуточный: подход до внешней кисти, скрытый переход до
          // фактической границы и нулевая контрольная точка в центре.
          const visualContact = getVisualBrushContact(clickedArea, approachPoint, boundary.point);
          const visualEntryPoint = visualContact
            ? visualContact.routePoint
            : findNearestRoutePointOnSettlementBrush(approachPoint, clickedArea);
          if (visualEntryPoint && clickedArea.center &&
              Number.isFinite(Number(clickedArea.center.lat)) &&
              Number.isFinite(Number(clickedArea.center.lng))) {
            const approachPath = getRouteSegmentAroundIntermediateCities(
              routePoints[routePoints.length - 1], visualEntryPoint
            );
            
            if (approachPath && approachPath.length >= 2) {
              approachPath.slice(1).forEach(point => {
                routePoints.push(window.applyRouteTravelSettings(point, clickPace, clickSpeedReduced));
              });
              const outerEntry = routePoints[routePoints.length - 1];
              const transitStart = window.copyRoutePointMetadata(
                outerEntry, L.latLng(outerEntry.lat, outerEntry.lng)
              );
              window.setRouteSegmentMode(transitStart, "settlement-count-only", clickedArea.id);
              routePoints.push(window.applyRouteTravelSettings(transitStart, clickPace, clickSpeedReduced));
              routePoints.push(window.applyRouteTravelSettings(window.setRouteSegmentMode(
                L.latLng(boundary.point.lat, boundary.point.lng),
                "settlement-count-only", clickedArea.id
              ), clickPace, clickSpeedReduced));
              routePoints.push(window.applyRouteTravelSettings(window.setRouteSegmentMode(
                L.latLng(Number(clickedArea.center.lat), Number(clickedArea.center.lng)),
                "settlement-zero", clickedArea.id
              ), clickPace, clickSpeedReduced));
            }
          }

          try {
            if (window.showSettlementOutline) {
              window.showSettlementOutline(clickedArea, 1);
            }
          } catch (outlineError) {
            console.error("Ошибка отображения обводки поселения:", outlineError);
          }

          const finalRoutePoint = routePoints[routePoints.length - 1];
          finishPartyRoute(finalRoutePoint || boundary.point);
          console.log("Маршрут завершён у поселения:", clickedArea.type, clickedArea.id);
          return;
        }
      }

      // Двойной клик вне города завершает маршрут в указанной точке.
      finishPartyRoute(latlng);
      return;
    }

    // Второй клик далеко от первого: сначала фиксируем первый.
    clearTimeout(pendingRouteClickTimer);
    const previousPosition = pendingRouteClickPosition;
    const previousPace = pendingRouteClickPace || routePace;
    const previousSpeedReduced = pendingRouteClickSpeedReduced !== null
      ? pendingRouteClickSpeedReduced : routeSpeedReduced;
    const previousArea = findSettlementAt(previousPosition);
    pendingRouteClickTimer = null;
    pendingRouteClickPosition = null;
    pendingRouteClickPace = null;
    pendingRouteClickSpeedReduced = null;

    if (previousArea) {
      activateIntermediateRouteCity(
        previousArea, previousPosition, previousPace, previousSpeedReduced
      );
    } else {
      window.addPartyRoutePoint(previousPosition, 0, previousPace, previousSpeedReduced);
    }
  }

  // Ожидаем второй клик ровно 180 мс.
  pendingRouteClickPosition = latlng;
  pendingRouteClickPace = clickPace;
  pendingRouteClickSpeedReduced = clickSpeedReduced;
  pendingRouteClickTimer = setTimeout(function() {
    const position = pendingRouteClickPosition;
    const segmentPace = pendingRouteClickPace || routePace;
    const segmentSpeedReduced = pendingRouteClickSpeedReduced !== null
      ? pendingRouteClickSpeedReduced : routeSpeedReduced;
    pendingRouteClickTimer = null;
    pendingRouteClickPosition = null;
    pendingRouteClickPace = null;
    pendingRouteClickSpeedReduced = null;

    if (!position || !window.routeMode || routeFinished) return;

    const area = findSettlementAt(position);
    if (area) {
      // Сначала обрабатываем другие поселения, которые маршрут пересечёт
      // раньше выбранного города, затем добавляем сам выбранный город.
      addInterveningSettlementsBeforeTarget(
        area, position, segmentPace, segmentSpeedReduced
      );
      // Одиночный клик по городу делает его промежуточным препятствием,
      // но не завершает маршрут и не добавляет фиктивную точку внутрь города.
      activateIntermediateRouteCity(area, position, segmentPace, segmentSpeedReduced);
    } else {
      window.addPartyRoutePoint(position, 0, segmentPace, segmentSpeedReduced);
    }
  }, 180);
};

// Движение курсора на ПК.
// Схлопываем частые mousemove-события в один рендер на кадр браузера:
// при длинном маршруте не нужно запускать полную перерисовку несколько
// раз за один кадр, иначе очередь обновлений начинает ощущаться как лаги.
let routePreviewFramePending = false;
map.on("mousemove", function(e) {
  // После возврата из панели подтверждения конечная точка зафиксирована:
  // до «Вернуть»/«Отменить» не показываем продолжение маршрута от флажка.
  if (!window.routeMode || routeFinished || !hasMouse) return;

  lastCursorPosition = e.latlng;
  if (routePreviewFramePending) return;

  routePreviewFramePending = true;
  requestAnimationFrame(function() {
    routePreviewFramePending = false;
    // Используем последнее актуальное положение курсора. Если за это время
    // пользователь кликнул, отменил маршрут или переключил режим, null не
    // даст отрисовать устаревший предпросмотр поверх нового состояния.
    const position = lastCursorPosition;
    if (!window.routeMode || routeFinished || !hasMouse || !position) return;

    // updateRouteLine обновляет маршрут и в конце применяет маску
    // наведённого поселения вместе со всеми выбранными промежуточными.
    updateRouteLine(position);
  });
});

// Во время перетаскивания карты Leaflet может обновить/перенести SVG renderer.
// Сразу перепривязываем маски пройденной линии к актуальным SVG-путям, чтобы
// уже скрытый участок не появлялся повторно над маркером до следующего кадра.
function refreshPartyPlaybackDuringMapMove() {
  const state = window.partyPlaybackState;
  if (!state || state.status !== "playing" || routeMarkerAnimations.length > 0) return;
  const distance = window.getPartyPlaybackDistance(state, window.getSynchronizedRouteNow());
  partyPlaybackDistance = window.partyPlaybackDistance = distance;
  // Сначала обновляем сам жетон по текущему времени и новой позиции карты,
  // затем режем линию точно под его фактическим экранным положением.
  const position = getPartyPlaybackPositionForDistance(distance);
  if (position) window.setPartyMarkerPlaybackPosition(position);
  updatePartyPlaybackRouteLine(distance);
}
map.on("movestart", function() {
  partyMapMoveTransformActive = true;
});
map.on("move", refreshPartyPlaybackDuringMapMove);
map.on("moveend", function() {
  partyMapMoveTransformActive = false;
  schedulePartyMapTransformRefresh();
});
map.on("zoomstart", function() {
  partyMapZoomTransformActive = true;
});
map.on("zoomend", function() {
  partyMapZoomTransformActive = false;
  schedulePartyMapTransformRefresh();
});

// При изменении масштаба пересобираем группы крестиков,
// чтобы они не накладывались друг на друга.
map.on("zoomend", function() {
  // Сохраняем фактический угол до пересоздания иконки: при предпросмотре
  // маршрута смена масштаба не должна разворачивать отряд к временной линии.
  let preservedPreviewAngle = null;
  if (partyMarker && partyMarker._icon) {
    const oldArtwork = partyMarker._icon.querySelector("img");
    if (oldArtwork) preservedPreviewAngle = getPartyMarkerRenderedAngle(oldArtwork);
  }
  // Обновляем размер маркера отряда при изменении масштаба
  if (partyMarker) {
    partyIcon = createPartyIcon();
    partyMarker.setIcon(partyIcon);
    if (partyMarker._icon) {
      const hiddenByTerminalState = Boolean(window.partyMarkerHiddenForSettlementExit) ||
        isTerminalSettlementPaused(window.partyPlaybackState) ||
        (window.partyPlaybackState && window.partyPlaybackState.status === "playing" &&
          isPartyMarkerInsideSettlementTransit(partyPlaybackDistance));
      if (hiddenByTerminalState) setPartyMarkerVisible(false);
    }
    if (Number.isFinite(preservedPreviewAngle) && partyMarker._icon) {
      const newArtwork = partyMarker._icon.querySelector("img");
      if (newArtwork) {
        newArtwork.style.transitionDuration = "0ms";
        newArtwork.style.transform = `rotate(${preservedPreviewAngle}deg)`;
        partyMarker._partyBearing = preservedPreviewAngle;
      }
    }
  }
  // Сначала переводим активные анимации на новую экранную шкалу,
  // сохраняя их текущий прогресс, и только затем перерисовываем маршрут.
  rebaseRouteMarkerAnimationsForZoom();
  if (routeIntermediateBrushLayers.length) {
    refreshRouteIntermediateCityOutlines();
  }
  if (routePoints.length >= 2 || window.routeMode) {
    updateRouteLine(lastCursorPosition);
  }
  // updateRouteLine пересоздаёт жетоны. Сразу после перерисовки удаляем те,
  // чьи точки уже пройдены, чтобы они не вспыхивали снова после смены зума.
  if (window.partyPlaybackState && routePoints.length >= 2 &&
      !window.routeMode && !window.routePendingConfirmation &&
      !window.routeEditingConfirmedRoute) {
    if (window.partyPlaybackState.status === "playing") {
      partyPlaybackDistance = window.partyPlaybackDistance = window.getPartyPlaybackDistance(
        window.partyPlaybackState, window.getSynchronizedRouteNow()
      );
    }
    updatePartyPlaybackRouteTokens(partyPlaybackDistance);
  }
  // setIcon() создаёт новый img. Восстанавливаем текущий визуальный угол
  // без сброса в 0 и не запускаем начальную трёхсекундную анимацию заново.
  if (partyMarker && routePoints.length >= 2 && !window.routeMode &&
      !window.routePendingConfirmation && !window.routeEditingConfirmedRoute) {
    const now = window.getSynchronizedRouteNow();
    const initialTurnUntil = Number(partyMarker._partyInitialTurnUntil) || 0;
    let bearingDistance = partyPlaybackDistance;
    if (now < initialTurnUntil) {
      bearingDistance = Number(partyMarker._partyInitialTurnDistance) || 0;
      const artwork = partyMarker._icon && partyMarker._icon.querySelector("img");
      if (artwork) {
        const currentAngle = getPartyMarkerInitialTurnAngle(now);
        artwork.style.transitionDuration = "0ms";
        artwork.style.transform = `rotate(${currentAngle}deg)`;
        void artwork.getBoundingClientRect();
      }
      window.setPartyMarkerBearingForDistance(bearingDistance, false, true);
    } else {
      if (window.partyPlaybackState && window.partyPlaybackState.status === "playing") {
        bearingDistance = window.getPartyPlaybackDistance(window.partyPlaybackState, now);
      }
      window.setPartyMarkerBearingForDistance(bearingDistance, false, false, true);
    }
  }
  // После смены масштаба SVG иногда пересчитывает экранные координаты
  // маски на кадр позже, чем Leaflet пересоздаёт путь. Повторно накладываем
  // маску после двух кадров, чтобы на паузе не мигал отдельный участок линии.
  if (window.partyPlaybackState && routePoints.length >= 2 &&
      !window.routeMode && !window.routePendingConfirmation &&
      !window.routeEditingConfirmedRoute) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const state = window.partyPlaybackState;
      if (!state || Number(state.routeStartedAt) !== Number(window.routePlaybackRouteStartedAt)) return;
      const distance = state.status === "playing"
        ? window.getPartyPlaybackDistance(state, window.getSynchronizedRouteNow())
        : Math.max(0, Number(state.startDistance) || 0);
      partyPlaybackDistance = window.partyPlaybackDistance = distance;
      const position = window.getPartyPlaybackDisplayPosition(distance);
      if (position) window.setPartyMarkerPlaybackPosition(position);
      updatePartyPlaybackRouteLine(distance);
      updatePartyPlaybackRouteTokens(distance);
    }));
  }

});

        } else {
          // Если маркер уже есть — меняем его положение
          partyMarker.setLatLng(coordinates);
        }

        if (window.partyPlaybackState && window.routePlaybackRouteStartedAt &&
            Number(window.partyPlaybackState.routeStartedAt) === Number(window.routePlaybackRouteStartedAt) &&
            routePoints.length >= 2) {
          const playbackDistance = window.getPartyPlaybackDistance(
            window.partyPlaybackState, window.getSynchronizedRouteNow()
          );
          const playbackPosition = window.getPartyPlaybackDisplayPosition(playbackDistance);
          if (playbackPosition) window.setPartyMarkerPlaybackPosition(playbackPosition);
          const bearingNow = window.getSynchronizedRouteNow();
          const initialTurnUntil = Number(partyMarker && partyMarker._partyInitialTurnUntil) || 0;
          if (bearingNow >= Math.max(Number(window.partyPlaybackState.startedAt || 0), initialTurnUntil)) {
            window.setPartyMarkerBearingForDistance(playbackDistance, false);
          }
        }

        // Маркер иногда создаётся позже снимка маршрута. В таком случае
        // запускаем разворот сразу после добавления его иконки на карту.
        window.startPartyInitialTurnAfterRouteRedraw();
        console.log("Положение отряда:", coordinates);
      });

    } catch (error) {
      console.error("Ошибка загрузки отряда:", error);
    }
  }

 // =====================================
  // НЕВИДИМЫЕ ОБЛАСТИ ГОРОДОВ И ДЕРЕВЕНЬ
  // =====================================

  function pointInSettlement(point, polygon) {
    const x = point.lng;
    const y = point.lat;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].lng, yi = polygon[i].lat;
      const xj = polygon[j].lng, yj = polygon[j].lat;
      const intersects = ((yi > y) !== (yj > y)) &&
        (x < (xj - xi) * (y - yi) / ((yj - yi) || 0.0000001) + xi);
      if (intersects) inside = !inside;
    }
    return inside;
  }
  window.pointInSettlement = pointInSettlement;

  function findSettlementAt(point) {
    // Поиск области не должен ломаться, если Firebase ещё не загрузил список.
    const areas = Array.isArray(window.settlementAreas) ? window.settlementAreas : [];
    // Если области пересекаются, выбираем самую маленькую: это наиболее
    // конкретное поселение, в которое попал курсор.
    const matches = areas.filter(area =>
      Array.isArray(area.points) && area.points.length >= 3 &&
      pointInSettlement(point, area.points)
    );
    if (!matches.length) return null;
    return matches.sort((a, b) => polygonArea(a.points) - polygonArea(b.points))[0];
  }

  function polygonArea(points) {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const next = points[(i + 1) % points.length];
      area += points[i].lng * next.lat - next.lng * points[i].lat;
    }
    return Math.abs(area / 2);
  }

  function findNearestSettlementBoundaryPoint(origin, polygon) {
    if (!polygon || polygon.length < 3) return null;
    const originPoint = map.latLngToLayerPoint(origin);
    let best = null;
    let bestDistance = Infinity;

    for (let i = 0; i < polygon.length; i++) {
      const a = map.latLngToLayerPoint(polygon[i]);
      const b = map.latLngToLayerPoint(polygon[(i + 1) % polygon.length]);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared > 0
        ? Math.max(0, Math.min(1, ((originPoint.x - a.x) * dx + (originPoint.y - a.y) * dy) / lengthSquared))
        : 0;
      const projected = L.point(a.x + t * dx, a.y + t * dy);
      const distance = originPoint.distanceTo(projected);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = {
          point: map.layerPointToLatLng(projected),
          segmentIndex: i,
          segmentT: t
        };
      }
    }
    return best;
  }

  // Единый расчёт открытого контура поселения. Не зависит от внешних
  // диагностических функций: начинает с ближайшей точки границы и обходит
  // исходный полигон в направлении движения к границе.
  function getOpenSettlementContour(area, startPoint, approachPoint) {
    if (!area || !Array.isArray(area.points) || area.points.length < 3 || !startPoint) return [];
    const boundary = findNearestSettlementBoundaryPoint(startPoint, area.points);
    if (!boundary || !boundary.point) return [];

    const points = area.points;
    const count = points.length;
    const segment = boundary.segmentIndex;
    const start = boundary.point;
    const startPx = map.latLngToLayerPoint(start);
    // Для финального построения направление берём из последнего участка маршрута,
    // а не из нулевого вектора от граничной точки к самой себе.
    const approach = map.latLngToLayerPoint(approachPoint || startPoint);
    const incoming = L.point(startPx.x - approach.x, startPx.y - approach.y);
    const a = map.latLngToLayerPoint(points[segment]);
    const b = map.latLngToLayerPoint(points[(segment + 1) % count]);
    const tangent = L.point(b.x - a.x, b.y - a.y);
    const direction = incoming.x * tangent.x + incoming.y * tangent.y >= 0 ? 1 : -1;

    const contour = [start];
    if (direction > 0) {
      for (let step = 1; step <= count; step++) contour.push(points[(segment + step) % count]);
    } else {
      for (let step = 0; step < count; step++) contour.push(points[(segment - step + count) % count]);
    }

    const layerPoints = contour.map(point => map.latLngToLayerPoint(point));
    const lengths = [];
    let total = 0;
    for (let i = 1; i < layerPoints.length; i++) {
      const len = layerPoints[i - 1].distanceTo(layerPoints[i]);
      lengths.push(len);
      total += len;
    }
    if (total < 1) return [];

    // Оставляем небольшой разрыв: росчерк не замыкает окружность.
    const target = total * 0.88;
    let used = 0;
    const result = [contour[0]];
    for (let i = 0; i < lengths.length; i++) {
      const len = lengths[i];
      if (used + len <= target) {
        result.push(contour[i + 1]);
        used += len;
      } else {
        const t = Math.max(0, Math.min(1, (target - used) / Math.max(len, 0.0001)));
        const a = layerPoints[i], b = layerPoints[i + 1];
        result.push(map.layerPointToLatLng(L.point(a.x + (b.x-a.x)*t, a.y + (b.y-a.y)*t)));
        break;
      }
    }
    return result;
  }

  // Контур теперь детерминированный: один и тот же отступ для каждого
  // поселения, без случайных профилей и повторной генерации при движении мыши.
  const SETTLEMENT_OUTWARD_OFFSET = 18; // CSS-пиксели
  let settlementContourVariant = null;

  function makeRandomizedSettlementContour(area, startPoint, approachPoint) {
    const base = getOpenSettlementContour(area, startPoint, approachPoint);
    if (!base || base.length < 2) return [];

    let signedArea = 0;
    const polygon = area.points;
    for (let i = 0; i < polygon.length; i++) {
      const a = map.latLngToLayerPoint(polygon[i]);
      const b = map.latLngToLayerPoint(polygon[(i + 1) % polygon.length]);
      signedArea += a.x * b.y - b.x * a.y;
    }
    const outwardSign = signedArea >= 0 ? 1 : -1;
    let travelled = 0;
    return base.map((point, i) => {
      const pixel = map.latLngToLayerPoint(point);
      if (i > 0) travelled += pixel.distanceTo(map.latLngToLayerPoint(base[i - 1]));
      const prev = map.latLngToLayerPoint(base[Math.max(0, i - 1)]);
      const next = map.latLngToLayerPoint(base[Math.min(base.length - 1, i + 1)]);
      const dx = next.x - prev.x, dy = next.y - prev.y;
      const magnitude = Math.sqrt(dx*dx + dy*dy) || 1;
      const nx = (dy / magnitude) * outwardSign;
      const ny = (-dx / magnitude) * outwardSign;
      // Начальная точка остаётся точно в месте касания маршрута;
      // далее контур плавно выходит на постоянный экранный отступ.
      const ramp = Math.min(1, travelled / 22);
      const offset = SETTLEMENT_OUTWARD_OFFSET * ramp;
      return map.layerPointToLatLng(L.point(pixel.x + nx*offset, pixel.y + ny*offset));
    });
  }

  function getSettlementContourVariant(area, startPoint, approachPoint, forceNew) {
    if (!area) return [];
    const needsNew = forceNew || !settlementContourVariant ||
      String(settlementContourVariant.areaId) !== String(area.id);
    if (needsNew) {
      const path = makeRandomizedSettlementContour(area, startPoint, approachPoint);
      settlementContourVariant = { areaId: area.id, path, startPoint, approachPoint };
    }
    return settlementContourVariant.path || [];
  }

  // Толщина совпадает с обычной пунктирной линией маршрута (4.5 CSS px).
  // Геометрия ленты строится в экранных координатах, поэтому ширина
  // остаётся визуально постоянной при любом масштабе карты.
  const SETTLEMENT_TRACE_BASE_WIDTH = 4.5;

  function makeTaperedSettlementPolygon(latlngs, maxWidth, opacity) {
    if (!latlngs || latlngs.length < 2) return null;
    const pts = latlngs.map(ll => map.latLngToLayerPoint(ll));
    const left = [], right = [];
    const baseWidth = Number.isFinite(maxWidth) ? maxWidth : SETTLEMENT_TRACE_BASE_WIDTH;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let dx = next.x - prev.x, dy = next.y - prev.y;
      const mag = Math.sqrt(dx*dx + dy*dy) || 1;
      const nx = -dy / mag, ny = dx / mag;
      const t = i / Math.max(1, pts.length - 1);

      // До середины сохраняем почти полную толщину. После середины
      // сужение сначала едва заметно, а ближе к концу резко усиливается.
      const taperProgress = Math.max(0, Math.min(1, (t - 0.5) / 0.5));
      const taper = Math.pow(taperProgress, 2.8);
      const width = baseWidth * (1 - 0.96 * taper);
      left.push(map.layerPointToLatLng(L.point(pts[i].x + nx*width/2, pts[i].y + ny*width/2)));
      right.push(map.layerPointToLatLng(L.point(pts[i].x - nx*width/2, pts[i].y - ny*width/2)));
    }
    return L.polygon(left.concat(right.reverse()), {
      stroke: false,
      fill: true,
      fillColor: "#171512",
      fillOpacity: opacity,
      interactive: false,
      smoothFactor: 1
    });
  }

  let settlementHoverOutline = null;
  let settlementSelectedOutline = null;
  let settlementHoverPath = null;
  let settlementSelectedPath = null;
  let settlementSelectedArea = null;
  let settlementHoverAreaId = null;
  let settlementHoverArea = null;
  let hiddenRouteLayers = [];
  const settlementTraceLayers = new Map();
  const settlementTracePaths = new Map();
  let activeSettlementTrace = null;

  // Отдельное хранилище для завершённых и анимируемых контуров сухой кисти.
  // Оно нужно, чтобы сохранять обводку при смене масштаба.
  const settlementBrushTraceLayers = new Map();
  // Несколько поселений могут начать анимацию почти одновременно, если
  // маршрут проходит через них близко друг к другу. Храним активные
  // анимации отдельно, чтобы следующая не обрывала предыдущую.
  const activeSettlementBrushTraces = new Map();
  // При открытии редактора активная кисть ставится на паузу, но её прогресс
  // сохраняется, чтобы масштабирование не превращало частичную обводку в полную.
  const pausedSettlementBrushTraces = new Map();

  // Изолированный тестовый рендерер сухой кисти А.
  // Он использует уже сохранённую геометрию area.points и не меняет
  // маршруты, Firebase, выбор поселения или существующую анимацию.
  let settlementBrushTestEnabled = false;
  let settlementBrushPreviewLayers = [];
  let settlementBrushSelectedLayers = [];
  let settlementBrushPreviewArea = null;
  let settlementBrushSelectedArea = null;
  let settlementBrushSelectedAreaId = null;

  function ensureSettlementDryBrushPane() {
    let pane = map.getPane("settlement-dry-brush-pane");
    if (!pane) pane = map.createPane("settlement-dry-brush-pane");
    // Выше обычных маршрутных линий и привалов, но ниже флажков маршрута.
    pane.style.zIndex = "675";
    pane.style.pointerEvents = "none";
    return pane;
  }

  function removeSettlementBrushLayers(layers) {
    (layers || []).forEach(layer => {
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    });
    return [];
  }

  // Постоянный замкнутый контур со смещением в экранных пикселях.
  // Он не меняет форму при наведении/клике и пересчитывается после zoomend.
  function getSettlementDryBrushPath(area) {
    if (!area) return [];
    // brushPoints — отдельная геометрия только для видимой кисти.
    // area.points по-прежнему отвечает за обнаружение поселения и маршруты.
    const contourPoints = Array.isArray(area.brushPoints) && area.brushPoints.length >= 3
      ? area.brushPoints
      : area.points;
    if (!Array.isArray(contourPoints) || contourPoints.length < 3) return [];
    const points = contourPoints.map(point => map.latLngToLayerPoint(point));
    let signedArea = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      signedArea += a.x * b.y - b.x * a.y;
    }
    const outwardSign = signedArea >= 0 ? 1 : -1;
    // Наружное смещение постепенно уменьшается при отдалении карты.
    const zoomScale = map.getZoomScale(map.getZoom(), 0);
    const offset = 4.5 * Math.pow(zoomScale, 0.55);
    const result = points.map((point, i) => {
      const previous = points[(i - 1 + points.length) % points.length];
      const next = points[(i + 1) % points.length];
      const dx = next.x - previous.x, dy = next.y - previous.y;
      const length = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = (dy / length) * outwardSign;
      const ny = (-dx / length) * outwardSign;
      return L.point(point.x + nx * offset, point.y + ny * offset);
    });
    result.push(result[0]);
    return result;
  }

  function sampleSettlementBrushPath(points, distance) {
    const sampled = [];
    let travelled = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const length = a.distanceTo(b);
      if (length < 0.01) continue;
      const steps = Math.max(1, Math.ceil(length / distance));
      for (let j = 0; j < steps; j++) {
        const t = j / steps;
        sampled.push({
          point: L.point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t),
          distance: travelled + length * t
        });
      }
      travelled += length;
    }
    sampled.push({ point: points[points.length - 1], distance: travelled });
    return { samples: sampled, total: travelled };
  }

  // Возвращает долю временной шкалы, к которой последний мазок кисти
  // уже полностью проявился. Это позволяет не заставлять маршрут ждать
  // оставшуюся невидимую часть расчётного периметра.
  function getSettlementDryBrushCompletionProgress(area, revealStartPoint = null, dashStep = 18) {
    const path = getSettlementDryBrushPath(area);
    if (path.length < 4) return 1;
    const zoomScale = map.getZoomScale(map.getZoom(), 0);
    const brushScale = Math.pow(zoomScale, 0.43);
    const sampledData = sampleSettlementBrushPath(path, 2.4 * brushScale);
    const samples = sampledData.samples;
    const total = sampledData.total;
    if (total < 12) return 1;

    let revealStartDistance = 0;
    if (revealStartPoint) {
      const target = map.latLngToLayerPoint(revealStartPoint);
      let nearestDistance = Infinity;
      samples.forEach(sample => {
        const distance = sample.point.distanceTo(target);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          revealStartDistance = sample.distance;
        }
      });
    }

    let cursor = 0;
    let strokeIndex = 0;
    let maxRevealAt = 0;
    while (cursor < total) {
      const seed = strokeIndex + 1;
      const strokeLength = (27 + (Math.sin(seed * 12.9898) * 0.5 + 0.5) * 25) * brushScale;
      const gap = (1.5 + (Math.sin(seed * 7.233) * 0.5 + 0.5) * 4.5) * brushScale;
      const end = Math.min(total, cursor + strokeLength);
      const strokeCenter = (cursor + end) / 2;
      const containsRevealStart = revealStartDistance >= cursor && revealStartDistance <= end;
      const clockwiseDistance = (strokeCenter - revealStartDistance + total) % total;
      const counterClockwiseDistance = (revealStartDistance - strokeCenter + total) % total;
      const nearestDirectionDistance = Math.min(clockwiseDistance, counterClockwiseDistance);
      const revealAt = containsRevealStart
        ? 0
        : Math.max(0, Math.min(1, nearestDirectionDistance / (total / 2)));
      maxRevealAt = Math.max(maxRevealAt, revealAt);
      cursor = end + gap;
      strokeIndex++;
    }

    const halfContourLength = total / 2;
    const revealWindow = Math.min(1, (dashStep * 1.5) / Math.max(1, halfContourLength));
    return Math.max(0.05, Math.min(1, maxRevealAt + revealWindow));
  }

  function createSettlementDryBrushLayers(area, opacity, revealStartPoint = null) {
    const path = getSettlementDryBrushPath(area);
    if (path.length < 4) return [];
    const pane = ensureSettlementDryBrushPane();
    const screenPoints = path.slice(0, -1);
    let contourArea = 0;
    for (let i = 0; i < screenPoints.length; i++) {
      const a = screenPoints[i], b = screenPoints[(i + 1) % screenPoints.length];
      contourArea += a.x * b.y - b.x * a.y;
    }
    const outwardSign = contourArea >= 0 ? 1 : -1;
    // Толщина, длина мазков и промежутки плавно уменьшаются при отдалении.
    const zoomScale = map.getZoomScale(map.getZoom(), 0);
    const brushScale = Math.pow(zoomScale, 0.43);
    const sampledData = sampleSettlementBrushPath(path, 2.4 * brushScale);
    const samples = sampledData.samples;
    const total = sampledData.total;
    if (total < 12) return [];

    // Если обводка запускается после прибытия в город, первым проявляется
    // участок кисти рядом с точкой касания маршрута.
    let revealStartDistance = 0;
    if (revealStartPoint) {
      const target = map.latLngToLayerPoint(revealStartPoint);
      let nearestDistance = Infinity;
      samples.forEach(sample => {
        const distance = sample.point.distanceTo(target);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          revealStartDistance = sample.distance;
        }
      });
    }

    const alpha = Number.isFinite(opacity) ? opacity : 1;
    const layers = [];
    const toLatLngs = pts => pts.map(pt => map.layerPointToLatLng(pt));

    // Короткие перекрывающиеся мазки с тонкими концами вместо сплошной толстой полосы.
    let cursor = 0;
    let strokeIndex = 0;
    while (cursor < total) {
      const seed = strokeIndex + 1;
      const strokeLength = (27 + (Math.sin(seed * 12.9898) * 0.5 + 0.5) * 25) * brushScale;
      const gap = (1.5 + (Math.sin(seed * 7.233) * 0.5 + 0.5) * 4.5) * brushScale;
      const end = Math.min(total, cursor + strokeLength);
      const section = samples.filter(sample => sample.distance >= cursor && sample.distance <= end);
      if (section.length >= 2) {
        const left = [], right = [];
        const baseWidth = (3.7 + (Math.sin(seed * 3.17) * 0.5 + 0.5) * 0.95) * brushScale;
        section.forEach((sample, index) => {
          const prev = section[Math.max(0, index - 1)].point;
          const next = section[Math.min(section.length - 1, index + 1)].point;
          const dx = next.x - prev.x, dy = next.y - prev.y;
          const mag = Math.sqrt(dx * dx + dy * dy) || 1;
          const nx = -dy / mag, ny = dx / mag;
          const t = index / Math.max(1, section.length - 1);
          // Сужение на обоих концах — характерный след сухой кисти.
          const taper = Math.pow(Math.sin(Math.PI * t), 0.72);
          const grain = 0.86 + 0.14 * Math.sin((index + seed) * 1.71);
          const half = Math.max(0.18, baseWidth * taper * grain / 2);
          const rough = Math.sin((index + seed * 2) * 2.37) * 0.28;
          left.push(L.point(sample.point.x + nx * (half + rough), sample.point.y + ny * (half + rough)));
          right.push(L.point(sample.point.x - nx * (half - rough), sample.point.y - ny * (half - rough)));
        });
        const stroke = L.polygon(toLatLngs(left.concat(right.reverse())), {
          pane: "settlement-dry-brush-pane", stroke: false, fill: true,
          fillColor: "#17130f", fillOpacity: alpha * (0.72 + (Math.sin(seed * 5.41) * 0.5 + 0.5) * 0.22),
          interactive: false, bubblingMouseEvents: false, smoothFactor: 0
        });
        const strokeCenter = (cursor + end) / 2;
        const containsRevealStart = revealStartDistance >= cursor && revealStartDistance <= end;
        // Контур раскрывается от точки прибытия сразу в обе стороны.
        // Для каждого мазка берём ближайшее расстояние по часовой или
        // против часовой стрелки, поэтому обе половины идут синхронно.
        const clockwiseDistance = (strokeCenter - revealStartDistance + total) % total;
        const counterClockwiseDistance = (revealStartDistance - strokeCenter + total) % total;
        const nearestDirectionDistance = Math.min(clockwiseDistance, counterClockwiseDistance);
        stroke._settlementBrushRevealAt = containsRevealStart
          ? 0
          : Math.max(0, Math.min(1, nearestDirectionDistance / (total / 2)));
        layers.push(stroke);
      }
      cursor = end + gap;
      strokeIndex++;
    }

    // Тонкие внешние следы щетины: короткие прочерки снаружи основного мазка.
    const bristles = [];
    for (let i = 0; i < samples.length; i += 3) {
      const sample = samples[i];
      const prev = samples[Math.max(0, i - 1)].point;
      const next = samples[Math.min(samples.length - 1, i + 1)].point;
      const dx = next.x - prev.x, dy = next.y - prev.y;
      const mag = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = (dy / mag) * outwardSign;
      const ny = (-dx / mag) * outwardSign;
      const seed = i + 3;
      const reach = (2.2 + (Math.sin(seed * 8.31) * 0.5 + 0.5) * 3.8) * brushScale;
      const tangent = (Math.sin(seed * 4.73) * 0.5) * 3.2 * brushScale;
      const length = (3.5 + (Math.sin(seed * 6.17) * 0.5 + 0.5) * 7.5) * brushScale;
      const start = L.point(sample.point.x + nx * reach, sample.point.y + ny * reach);
      const finish = L.point(start.x + nx * length * 0.45 - dy / mag * tangent, start.y + ny * length * 0.45 + dx / mag * tangent);
      bristles.push([map.layerPointToLatLng(start), map.layerPointToLatLng(finish)]);
    }
    if (bristles.length) {
      const bristleLayer = L.polyline(bristles, {
        pane: "settlement-dry-brush-pane", color: "#17130f", weight: 0.85 * brushScale,
        opacity: alpha * 0.58, lineCap: "butt", lineJoin: "round",
        interactive: false, bubblingMouseEvents: false, smoothFactor: 0
      });
      bristleLayer._settlementBrushRevealAt = 0.72;
      layers.push(bristleLayer);
    }

    // Редкие тонкие внутренние просветы разбивают мазок и добавляют сухую фактуру.
    const dryMarks = [];
    for (let i = 2; i < samples.length; i += 7) {
      const sample = samples[i];
      const prev = samples[Math.max(0, i - 1)].point;
      const next = samples[Math.min(samples.length - 1, i + 1)].point;
      const dx = next.x - prev.x, dy = next.y - prev.y;
      const mag = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = -dy / mag, ny = dx / mag;
      const seed = i + 17;
      const shift = ((Math.sin(seed * 2.91) * 0.5 + 0.5) * 1.7 - 0.85) * brushScale;
      const length = (3 + (Math.sin(seed * 7.13) * 0.5 + 0.5) * 5) * brushScale;
      const a = L.point(sample.point.x + nx * shift, sample.point.y + ny * shift);
      const b = L.point(a.x + dx / mag * length, a.y + dy / mag * length);
      dryMarks.push([map.layerPointToLatLng(a), map.layerPointToLatLng(b)]);
    }
    if (dryMarks.length) {
      const dryMarkLayer = L.polyline(dryMarks, {
        pane: "settlement-dry-brush-pane", color: "#eee2c8", weight: 0.65 * brushScale,
        opacity: alpha * 0.26, lineCap: "butt", interactive: false,
        bubblingMouseEvents: false, smoothFactor: 0
      });
      dryMarkLayer._settlementBrushRevealAt = 0.88;
      layers.push(dryMarkLayer);
    }

    layers.forEach(layer => layer.addTo(map));
    return layers;
  }

  function drawSettlementBrushPreview(area) {
    settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
    settlementBrushPreviewArea = area || null;
    if (area) settlementBrushPreviewLayers = createSettlementDryBrushLayers(area, 0.76);
  }

  function drawSettlementBrushSelected(area, opacity) {
    settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
    settlementBrushPreviewArea = null;
    settlementBrushSelectedLayers = removeSettlementBrushLayers(settlementBrushSelectedLayers);
    settlementBrushSelectedArea = area || null;
    settlementBrushSelectedAreaId = area ? String(area.id) : null;
    if (area) settlementBrushSelectedLayers = createSettlementDryBrushLayers(area, Number.isFinite(opacity) ? opacity : 0.96);
  }

  // Новая постоянная форма включается только для тех поселений,
  // которым ведущий уже сохранил отдельный brushPoints в редакторе.
  // Остальные поселения продолжают использовать прежнюю обводку.
  function shouldUseSettlementDryBrush(area) {
    return !!area && (
      (Array.isArray(area.brushPoints) && area.brushPoints.length >= 3) ||
      settlementBrushTestEnabled
    );
  }

  function removeSettlementLayer(layer) {
    if (layer && map.hasLayer(layer)) map.removeLayer(layer);
  }

  function restoreRouteLayersForSettlement() {
    hiddenRouteLayers.forEach(function(item) {
      if (!item.layer || !map.hasLayer(item.layer)) return;
      if (item.latlngs && typeof item.layer.setLatLngs === "function") {
        item.layer.setLatLngs(item.latlngs);
      }
      if (item.markerOpacity !== undefined && typeof item.layer.setOpacity === "function") {
        item.layer.setOpacity(item.markerOpacity);
      }
      if (item.style && typeof item.layer.setStyle === "function") {
        item.layer.setStyle(item.style);
      }
    });
    hiddenRouteLayers = [];
  }
  window.restoreRouteLayersForSettlement = restoreRouteLayersForSettlement;
  window.discardRouteLayersForSettlement = function() {
    hiddenRouteLayers = [];
  };

  // Для стирания маршрута используем не невидимую область поселения,
  // а фактическую внешнюю геометрию кисти. Так маршрут исчезает и в
  // пространстве между границей города и увеличенной визуальной обводкой.
  function getSettlementBrushErasePolygon(area, extraPixels) {
    const path = getSettlementDryBrushPath(area);
    if (path.length < 4) return [];
    const points = path.slice(0, -1).map(point => L.point(point.x, point.y));
    let signedArea = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      signedArea += a.x * b.y - b.x * a.y;
    }
    const outwardSign = signedArea >= 0 ? 1 : -1;
    const padding = Math.max(0, Number(extraPixels) || 0);
    return points.map((point, i) => {
      const previous = points[(i - 1 + points.length) % points.length];
      const next = points[(i + 1) % points.length];
      const dx = next.x - previous.x, dy = next.y - previous.y;
      const length = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = (dy / length) * outwardSign;
      const ny = (-dx / length) * outwardSign;
      return map.layerPointToLatLng(L.point(point.x + nx * padding, point.y + ny * padding));
    });
  }
  window.getSettlementBrushErasePolygon = getSettlementBrushErasePolygon;

  // Возвращает кратчайший участок между двумя точками, обходящий внешнюю
  // границу визуальной кисти. В отличие от невидимой области area.points,
  // здесь используется brushPoints и тот же экранный контур, что рисуется игроку.
  function getShortestPathAroundSettlementBrush(start, end, area) {
    if (!start || !end || !area) return null;

    const polygon = getSettlementBrushErasePolygon(area, 4);
    if (!Array.isArray(polygon) || polygon.length < 3) return [start, end];

    const startPx = map.latLngToLayerPoint(start);
    const endPx = map.latLngToLayerPoint(end);

    function segmentIsClear(a, b) {
      const aPx = map.latLngToLayerPoint(a);
      const bPx = map.latLngToLayerPoint(b);
      const length = aPx.distanceTo(bPx);
      const steps = Math.max(2, Math.ceil(length / 4));

      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const sample = map.layerPointToLatLng(L.point(
          aPx.x + (bPx.x - aPx.x) * t,
          aPx.y + (bPx.y - aPx.y) * t
        ));
        if (pointInSettlement(sample, polygon)) return false;
      }
      return true;
    }

    // Если прямая не заходит в визуальную кисть, обход не нужен.
    if (segmentIsClear(start, end)) return [start, end];

    // Нельзя строить выход из города, пока курсор остаётся внутри его кисти.
    if (pointInSettlement(start, polygon) || pointInSettlement(end, polygon)) {
      return null;
    }

    // Уплотнённый контур может содержать сотни точек. Для поиска касательных
    // берём равномерные узлы, но дуги между ними сохраняем по исходному контуру.
    const maxNodes = 120;
    const stride = Math.max(1, Math.ceil(polygon.length / maxNodes));
    const indices = [];
    for (let i = 0; i < polygon.length; i += stride) indices.push(i);
    if (indices.length < 3) return null;

    const nodes = indices.map(index => polygon[index]);
    const count = nodes.length;
    const startIndex = count;
    const endIndex = count + 1;
    const graph = Array.from({ length: count + 2 }, () => []);

    function distance(a, b) {
      return map.latLngToLayerPoint(a).distanceTo(map.latLngToLayerPoint(b));
    }

    function addEdge(from, to, weight, points) {
      graph[from].push({ to, weight, points });
    }

    // Касательные от начала и конца маршрута к видимым точкам контура.
    for (let i = 0; i < count; i++) {
      if (segmentIsClear(start, nodes[i])) {
        addEdge(startIndex, i, distance(start, nodes[i]), [start, nodes[i]]);
        addEdge(i, startIndex, distance(start, nodes[i]), [nodes[i], start]);
      }
      if (segmentIsClear(end, nodes[i])) {
        addEdge(i, endIndex, distance(nodes[i], end), [nodes[i], end]);
        addEdge(endIndex, i, distance(nodes[i], end), [end, nodes[i]]);
      }
    }

    // Соседние узлы соединяем именно дугой исходного контура, а не хордой:
    // так путь гарантированно не срезает угол через внутренность города.
    function collectForwardArc(fromIndex, toIndex) {
      const result = [nodes[fromIndex]];
      let index = indices[fromIndex];
      const target = indices[toIndex];
      let guard = 0;

      while (index !== target && guard <= polygon.length) {
        index = (index + 1) % polygon.length;
        result.push(polygon[index]);
        guard++;
      }
      return result;
    }

    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      const forward = collectForwardArc(i, next);
      let forwardLength = 0;
      for (let j = 1; j < forward.length; j++) {
        forwardLength += distance(forward[j - 1], forward[j]);
      }
      addEdge(i, next, forwardLength, forward);

      const backward = forward.slice().reverse();
      addEdge(next, i, forwardLength, backward);
    }

    // Дейкстра по двум касательным и двум направлениям обхода контура.
    const totalNodes = count + 2;
    const distances = Array(totalNodes).fill(Infinity);
    const previous = Array(totalNodes).fill(null);
    const visited = Array(totalNodes).fill(false);
    distances[startIndex] = 0;

    for (let step = 0; step < totalNodes; step++) {
      let current = -1;
      let best = Infinity;
      for (let i = 0; i < totalNodes; i++) {
        if (!visited[i] && distances[i] < best) {
          best = distances[i];
          current = i;
        }
      }
      if (current < 0 || current === endIndex) break;
      visited[current] = true;

      graph[current].forEach(edge => {
        const candidate = distances[current] + edge.weight;
        if (candidate < distances[edge.to]) {
          distances[edge.to] = candidate;
          previous[edge.to] = { from: current, points: edge.points };
        }
      });
    }

    if (!Number.isFinite(distances[endIndex])) return null;

    const edges = [];
    let cursor = endIndex;
    while (cursor !== startIndex) {
      const entry = previous[cursor];
      if (!entry) return null;
      edges.push(entry.points);
      cursor = entry.from;
    }
    edges.reverse();

    const result = [start];
    edges.forEach(edgePoints => {
      edgePoints.forEach(point => {
        const last = result[result.length - 1];
        if (!last || distance(last, point) > 0.05) result.push(point);
      });
    });
    if (distance(result[result.length - 1], end) > 0.05) result.push(end);
    return result;
  }

  // Применяем препятствия по очереди к каждому пересекающему их сегменту.
  // Благодаря этому несколько выбранных городов не зависят от того,
  // в каком порядке игрок кликнул по ним.
  function getRouteSegmentAroundIntermediateCities(start, end, skipSettlementExit = false) {
    if (!start || !end) return null;

    if (!skipSettlementExit) {
      const exitPath = getRouteSegmentFromSettlementCenter(start, end);
      if (exitPath) return exitPath;
    }

    let path = [start, end];
    const ids = Array.isArray(window.routeIntermediateCityIds)
      ? window.routeIntermediateCityIds : [];
    const areas = Array.isArray(window.settlementAreas)
      ? window.settlementAreas : [];
    const obstacles = ids
      .map(id => areas.find(item => String(item.id) === String(id)))
      .filter(Boolean);

    // Повторные проходы нужны, если обход одного города создал новый
    // пересекающийся участок рядом с другим уже выбранным городом.
    for (let pass = 0; pass <= obstacles.length; pass++) {
      let changed = false;

      for (const area of obstacles) {
        const polygon = getSettlementBrushErasePolygon(area, 4);
        if (polygon.length < 3) continue;

        // Если участок начинается на границе выбранного города или внутри
        // его визуальной кисти, это именно выход из города, а не попытка
        // пересечь его как препятствие. Разрешаем построение через кисть:
        // ниже маршрутная линия и жетоны будут скрыты внутри её контура.
        const startPx = map.latLngToLayerPoint(start);
        let distanceToStartBoundary = Infinity;
        for (let edge = 0; edge < polygon.length; edge++) {
          const a = map.latLngToLayerPoint(polygon[edge]);
          const b = map.latLngToLayerPoint(polygon[(edge + 1) % polygon.length]);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const lengthSquared = dx * dx + dy * dy;
          const t = lengthSquared > 0
            ? Math.max(0, Math.min(1,
                ((startPx.x - a.x) * dx + (startPx.y - a.y) * dy) / lengthSquared
              ))
            : 0;
          const projected = L.point(a.x + dx * t, a.y + dy * t);
          distanceToStartBoundary = Math.min(
            distanceToStartBoundary,
            startPx.distanceTo(projected)
          );
        }
        if (pointInSettlement(start, polygon) || distanceToStartBoundary <= 12) {
          continue;
        }

        const nextPath = [path[0]];
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1];
          const b = path[i];
          const aPx = map.latLngToLayerPoint(a);
          const bPx = map.latLngToLayerPoint(b);
          const steps = Math.max(2, Math.ceil(aPx.distanceTo(bPx) / 4));
          let intersects = false;

          for (let step = 1; step < steps; step++) {
            const t = step / steps;
            const sample = map.layerPointToLatLng(L.point(
              aPx.x + (bPx.x - aPx.x) * t,
              aPx.y + (bPx.y - aPx.y) * t
            ));
            if (pointInSettlement(sample, polygon)) {
              intersects = true;
              break;
            }
          }

          if (!intersects) {
            nextPath.push(b);
            continue;
          }

          const detour = getShortestPathAroundSettlementBrush(a, b, area);
          if (!detour || detour.length < 2) return null;
          nextPath.push(...detour.slice(1));
          changed = true;
        }
        path = nextPath;
      }

      if (!changed) break;
    }

    return path;
  }

  // Промежуточные обводки хранятся отдельно от обводки конечного города:
  // можно выбрать несколько городов, не стирая предыдущие.
  let routeIntermediateBrushLayers = [];

  function clearRouteIntermediateCityOutlines() {
    routeIntermediateBrushLayers = removeSettlementBrushLayers(routeIntermediateBrushLayers);
  }

  function refreshRouteIntermediateCityOutlines() {
    clearRouteIntermediateCityOutlines();
    // После подтверждения маршрута город не получает предварительную
    // статичную кисть. Его контур появляется только через animateSettlementTrace,
    // когда анимированная линия маршрута действительно достигает границы.
    // Текущий город после перезагрузки восстанавливается отдельной функцией.
    if (window.routeAnimationPublished) return;

    const ids = Array.isArray(window.routeIntermediateCityIds)
      ? window.routeIntermediateCityIds : [];
    const areas = Array.isArray(window.settlementAreas)
      ? window.settlementAreas : [];
    const visibleIds = new Set(ids.map(id => String(id)));

    visibleIds.forEach(id => {
      if (settlementTraceLayers.has(id) || settlementBrushTraceLayers.has(id)) return;
      const area = areas.find(item => String(item.id) === id);
      if (!area) return;
      const layers = createSettlementDryBrushLayers(area, 0.96);
      layers.forEach(layer => {
        layer._routeIntermediateSettlementId = id;
      });
      routeIntermediateBrushLayers.push(...layers);
    });
  }

  function removeRouteIntermediateCityOutline(id) {
    const targetId = String(id);
    const remaining = [];
    routeIntermediateBrushLayers.forEach(layer => {
      if (String(layer._routeIntermediateSettlementId || '') === targetId) {
        removeSettlementLayer(layer);
      } else {
        remaining.push(layer);
      }
    });
    routeIntermediateBrushLayers = remaining;
  }

  function findNearestRoutePointOnSettlementBrush(origin, area) {
    if (!origin || !area) return null;

    // Точка подхода ставится на фактическую внешнюю границу кисти.
    // Сам маршрут затем может пройти под кистью: этот участок будет скрыт маской.
    const polygon = getSettlementBrushErasePolygon(area, 0);
    if (!Array.isArray(polygon) || polygon.length < 3) return null;

    const originPx = map.latLngToLayerPoint(origin);
    const screenPolygon = polygon.map(point => map.latLngToLayerPoint(point));
    let signedArea = 0;
    for (let i = 0; i < screenPolygon.length; i++) {
      const a = screenPolygon[i];
      const b = screenPolygon[(i + 1) % screenPolygon.length];
      signedArea += a.x * b.y - b.x * a.y;
    }
    const outwardSign = signedArea >= 0 ? 1 : -1;

    let bestPoint = null;
    let bestDistance = Infinity;
    let bestNormal = null;

    for (let i = 0; i < screenPolygon.length; i++) {
      const a = screenPolygon[i];
      const b = screenPolygon[(i + 1) % screenPolygon.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared > 0
        ? Math.max(0, Math.min(1,
            ((originPx.x - a.x) * dx + (originPx.y - a.y) * dy) / lengthSquared
          ))
        : 0;
      const projected = L.point(a.x + dx * t, a.y + dy * t);
      const distance = originPx.distanceTo(projected);

      if (distance < bestDistance) {
        const length = Math.sqrt(lengthSquared) || 1;
        bestDistance = distance;
        bestPoint = projected;
        bestNormal = L.point(
          (dy / length) * outwardSign,
          (-dx / length) * outwardSign
        );
      }
    }

    if (!bestPoint || !bestNormal) return null;

    // Небольшой отступ наружу не даёт новой опорной точке оказаться
    // внутри маски кисти из-за погрешности округления координат.
    const safePoint = L.point(
      bestPoint.x + bestNormal.x * 2.5,
      bestPoint.y + bestNormal.y * 2.5
    );
    return map.layerPointToLatLng(safePoint);
  }

  // Если маршрут начинается в центре уже выбранного поселения, сначала
  // выводим его к фактической границе (нулевая длина), затем к внешней
  // границе кисти (длина учитывается, но механики выключены).
  function getRouteSegmentFromSettlementCenter(start, end) {
    const ids = Array.isArray(window.routeIntermediateCityIds)
      ? window.routeIntermediateCityIds : [];
    const areas = Array.isArray(window.settlementAreas) ? window.settlementAreas : [];
    const area = ids.map(id => areas.find(item => String(item.id) === String(id)))
      .filter(Boolean).find(item => window.isRouteAtSettlementCenter(start, item));
    if (!area) return null;

    const visualPolygon = getSettlementBrushErasePolygon(area, 0);
    // Пока курсор остаётся внутри визуальной кисти, не создаём маршрутных
    // механик. При этом направление выхода определяется именно лучом от центра.
    if (pointInSettlement(end, visualPolygon)) {
      
      return [start];
    }

    // Ищем первое пересечение луча «центр -> курсор» с полигоном.
    // Поиск ближайшей к курсору точки границы давал скачки на другую сторону
    // поселения, особенно при вращении курсора вокруг центра.
    function firstRayIntersection(polygon) {
      if (!Array.isArray(polygon) || polygon.length < 3) return null;
      const origin = map.latLngToLayerPoint(start);
      const target = map.latLngToLayerPoint(end);
      const rx = target.x - origin.x;
      const ry = target.y - origin.y;
      const rayLengthSquared = rx * rx + ry * ry;
      if (rayLengthSquared < 0.0001) return null;
      let bestT = Infinity;

      for (let i = 0; i < polygon.length; i++) {
        const a = map.latLngToLayerPoint(polygon[i]);
        const b = map.latLngToLayerPoint(polygon[(i + 1) % polygon.length]);
        const sx = b.x - a.x;
        const sy = b.y - a.y;
        const qpx = a.x - origin.x;
        const qpy = a.y - origin.y;
        const denominator = rx * sy - ry * sx;
        if (Math.abs(denominator) < 0.000001) continue;
        const t = (qpx * sy - qpy * sx) / denominator;
        const u = (qpx * ry - qpy * rx) / denominator;
        if (t > 0.000001 && t <= 1.000001 && u >= -0.000001 && u <= 1.000001 && t < bestT) {
          bestT = t;
        }
      }
      if (!Number.isFinite(bestT)) return null;
      return map.layerPointToLatLng(L.point(
        origin.x + rx * bestT,
        origin.y + ry * bestT
      ));
    }

    const actualPointRaw = firstRayIntersection(area.points || []);
    const outerPointRaw = firstRayIntersection(visualPolygon);
    if (!actualPointRaw || !outerPointRaw) {
      
      return null;
    }

    const actualPoint = setRouteSegmentMode(
      L.latLng(actualPointRaw.lat, actualPointRaw.lng),
      "settlement-zero",
      area.id
    );
    const outerPoint = setRouteSegmentMode(
      L.latLng(outerPointRaw.lat, outerPointRaw.lng),
      "settlement-count-only",
      area.id
    );
    const outsidePath = getRouteSegmentAroundIntermediateCities(outerPoint, end, true);
    if (!outsidePath || outsidePath.length < 2) {
      
      return null;
    }
    return [start, actualPoint, outerPoint, ...outsidePath.slice(1)];
  }

  function findLastRouteEntryIntoSettlementBrush(points, area) {
    if (!Array.isArray(points) || points.length < 2 || !area) return null;
    const polygon = getSettlementBrushErasePolygon(area, 0);
    if (!Array.isArray(polygon) || polygon.length < 3) return null;
    if (!pointInSettlement(points[points.length - 1], polygon)) return null;

    let latestEntry = null;
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1];
      const end = points[i];
      const a = map.latLngToLayerPoint(start);
      const b = map.latLngToLayerPoint(end);
      const screenLength = a.distanceTo(b);
      const steps = Math.max(2, Math.ceil(screenLength / 2));
      let previousT = 0;
      let previousInside = pointInSettlement(start, polygon);

      for (let step = 1; step <= steps; step++) {
        const currentT = step / steps;
        const sample = map.layerPointToLatLng(L.point(
          a.x + (b.x - a.x) * currentT,
          a.y + (b.y - a.y) * currentT
        ));
        const currentInside = pointInSettlement(sample, polygon);

        if (!previousInside && currentInside) {
          let low = previousT;
          let high = currentT;
          for (let iteration = 0; iteration < 14; iteration++) {
            const middleT = (low + high) / 2;
            const middle = map.layerPointToLatLng(L.point(
              a.x + (b.x - a.x) * middleT,
              a.y + (b.y - a.y) * middleT
            ));
            if (pointInSettlement(middle, polygon)) high = middleT;
            else low = middleT;
          }
          const crossing = map.layerPointToLatLng(L.point(
            a.x + (b.x - a.x) * ((low + high) / 2),
            a.y + (b.y - a.y) * ((low + high) / 2)
          ));
          latestEntry = {
            segmentIndex: i,
            point: window.copyRoutePointMetadata(end, crossing)
          };
        }

        previousInside = currentInside;
        previousT = currentT;
      }
    }
    return latestEntry;
  }

  // Кнопка подтверждения может завершить маршрут прямо в последнем
  // выбранном одиночным кликом городе. В этом случае превращаем его из
  // промежуточного в конечный, не требуя отмены или двойного клика.
  window.canConfirmRouteAtLastSettlement = function() {
    // Этот обработчик вызывается из обновления предпросмотра. Состояние
    // завершения читаем через window-флаг: локальная переменная routeFinished
    // в этой функции недоступна из её области видимости.
    if (window.routePendingConfirmation || !Array.isArray(window.routeIntermediateCityIds) ||
        !window.routeIntermediateCityIds.length || !Array.isArray(window.routePoints) ||
        window.routePoints.length < 3) return false;
    const lastPoint = window.routePoints[window.routePoints.length - 1];
    const id = lastPoint && lastPoint._routeSettlementId != null
      ? String(lastPoint._routeSettlementId) : "";
    return Boolean(id && getRouteSegmentMode(lastPoint) === "settlement-zero" &&
      window.routeIntermediateCityIds.some(existingId => String(existingId) === id));
  };

  window.finishRouteAtLastSelectedSettlement = function() {
    if (!window.canConfirmRouteAtLastSettlement()) return false;
    const centerPoint = window.routePoints[window.routePoints.length - 1];
    const id = String(centerPoint._routeSettlementId);
    const area = (Array.isArray(window.settlementAreas) ? window.settlementAreas : [])
      .find(item => String(item.id) === id);
    if (!area) return false;

    let boundaryIndex = -1;
    for (let i = window.routePoints.length - 2; i >= 1; i--) {
      if (String(window.routePoints[i]._routeSettlementId || "") === id &&
          getRouteSegmentMode(window.routePoints[i]) === "settlement-count-only") {
        boundaryIndex = i;
        break;
      }
    }
    if (boundaryIndex < 1) return false;

    const approachPoint = window.routePoints[boundaryIndex - 1];
    const boundaryPoint = L.latLng(
      Number(window.routePoints[boundaryIndex].lat),
      Number(window.routePoints[boundaryIndex].lng)
    );

    // Сохраняем именно ту границу, к которой уже был проложен маршрут
    // при одиночном клике. Финальный участок будет построен заново до неё.
    window.routePoints.splice(boundaryIndex);
    window.routeIntermediateCityIds = window.routeIntermediateCityIds
      .filter(existingId => String(existingId) !== id);
    refreshRouteIntermediateCityOutlines();

    window.routeDestinationCityId = id;
    window.routeDestinationBoundaryPoint = boundaryPoint;
    window.routeDestinationApproachPoint = approachPoint;
    try {
      if (window.showSettlementOutline) window.showSettlementOutline(area, 1);
    } catch (outlineError) {
      console.error("Ошибка отображения обводки поселения:", outlineError);
    }

    finishPartyRoute(boundaryPoint);
    return Boolean(window.routePendingConfirmation);
  };

  function activateIntermediateRouteCity(
    area, clickedPoint = null, segmentPace = routePace,
    segmentSpeedReduced = routeSpeedReduced
  ) {
    if (!area || !area.id) return;
    if (!Array.isArray(window.routeIntermediateCityIds)) window.routeIntermediateCityIds = [];
    if (window.routeIntermediateCityIds.some(id => String(id) === String(area.id))) {
      
      return;
    }

    if (!area.center || !Number.isFinite(Number(area.center.lat)) ||
        !Number.isFinite(Number(area.center.lng)) ||
        !pointInSettlement(area.center, area.points || [])) {
      alert("У этого поселения ещё не установлен корректный центр. Попроси ведущего указать его в редакторе поселений.");
      return;
    }

    const currentRoutePoints = window.routePoints;
    const originalLastPoint = currentRoutePoints[currentRoutePoints.length - 1];
    if (!originalLastPoint) return;

    const approachTarget = clickedPoint || originalLastPoint;
    const visualPolygon = getSettlementBrushErasePolygon(area, 0);
    const lastPointInsideBrush = pointInSettlement(originalLastPoint, visualPolygon);
    let outerApproach = null;

    if (lastPointInsideBrush) {
      // Если до фактической границы уже успели добавить обычные точки
      // внутри визуальной кисти, удаляем этот участок целиком: все его
      // жетоны/дни перестают учитываться после выбора поселения.
      const entry = findLastRouteEntryIntoSettlementBrush(currentRoutePoints, area);
      if (entry) {
        const prefix = currentRoutePoints.slice(0, entry.segmentIndex);
        const lastPrefixPoint = prefix[prefix.length - 1];
        if (!lastPrefixPoint || lastPrefixPoint.distanceTo(entry.point) > 0.01) {
          prefix.push(entry.point);
        }
        currentRoutePoints.splice(0, currentRoutePoints.length, ...prefix);
        outerApproach = currentRoutePoints[currentRoutePoints.length - 1];
      } else {
        // Редкий случай: сам маршрут начался внутри визуальной кисти.
        // Считаем путь от старта до выхода транзитным, без игровых механик.
        const routeStart = currentRoutePoints[0];
        outerApproach = findNearestRoutePointOnSettlementBrush(routeStart, area);
        if (!outerApproach) return;
        currentRoutePoints.splice(1, currentRoutePoints.length - 1);
        currentRoutePoints.push(window.applyRouteTravelSettings(window.setRouteSegmentMode(
          L.latLng(outerApproach.lat, outerApproach.lng),
          "settlement-count-only",
          area.id
        ), segmentPace, segmentSpeedReduced));
        outerApproach = currentRoutePoints[currentRoutePoints.length - 1];
      }
    } else {
      // Если маршрут ещё не заходил в кисть, прокладываем его до внешней
      // границы обычным способом, сохраняя уже построенную геометрию.
      outerApproach = findNearestRoutePointOnSettlementBrush(originalLastPoint, area);
      if (!outerApproach) {
        console.warn("Не удалось определить внешнюю границу кисти поселения.");
        return;
      }
      const approachSegment = getRouteSegmentAroundIntermediateCities(originalLastPoint, outerApproach);
      if (!approachSegment || approachSegment.length < 2) {
        console.warn("Не удалось зафиксировать путь до промежуточного поселения.");
        return;
      }
      const committedApproachSegment = approachSegment.slice(1);
      committedApproachSegment.forEach(point => window.applyRouteTravelSettings(
        point, segmentPace, segmentSpeedReduced
      ));
      currentRoutePoints.push(...committedApproachSegment);
    }

    // Если марш был включён внутри предыдущего поселения, он начинает
    // действовать только после выхода за его внешнюю границу.
    if (window.routeForcedMarch && window.routeForcedMarchPendingExit) {
      window.routeForcedMarchPendingExit = false;
      window.routeForcedMarchEpochStartDistance = window.getLastSettlementTransitEndDistance(currentRoutePoints);
      window.routeForcedMarchStartDistance = window.routeForcedMarchEpochStartDistance;
      window.routeForcedMarchStartUnits = 0;
    }

    // Форсированный марш заканчивается у внешней границы нового поселения.
    // Его остаток не переносится внутрь и не возобновляется после выхода.
    const outerBoundaryDistance = window.getRouteTravelLength(currentRoutePoints);
    window.terminateForcedMarchAtSettlement(outerBoundaryDistance);

    const actualBoundary = findNearestSettlementBoundaryPoint(approachTarget, area.points);
    if (!actualBoundary || !actualBoundary.point) {
      console.warn("Не удалось определить фактическую границу поселения.");
      return;
    }

    currentRoutePoints.push(window.applyRouteTravelSettings(window.setRouteSegmentMode(
      L.latLng(actualBoundary.point.lat, actualBoundary.point.lng),
      "settlement-count-only",
      area.id
    ), segmentPace, segmentSpeedReduced));
    currentRoutePoints.push(window.applyRouteTravelSettings(window.setRouteSegmentMode(
      L.latLng(Number(area.center.lat), Number(area.center.lng)),
      "settlement-zero",
      area.id
    ), segmentPace, segmentSpeedReduced));

    window.routeIntermediateCityIds.push(String(area.id));
    window.lastCursorPosition = null;
    refreshRouteIntermediateCityOutlines();
    window.updateRouteLine(null, true);
    console.log("Поселение добавлено как промежуточное; маршрут продолжен из центра:", area.id);
  }
  // Стабильная маска жетонов не должна зависеть от экранной толщины сухой
  // кисти: та намеренно меняется при zoom. Для жетонов используем исходный
  // контур brushPoints (или points, если отдельного контура нет).
  function getSettlementMarkerMaskPolygon(area) {
    if (!area) return [];
    const source = Array.isArray(area.brushPoints) && area.brushPoints.length >= 3
      ? area.brushPoints
      : area.points;
    if (!Array.isArray(source) || source.length < 3) return [];
    return source.map(point => L.latLng(Number(point.lat), Number(point.lng)));
  }

  // Используется updateRouteLine для проверки самих игровых жетонов.
  // Маска стабильна при любом масштабе: маркер не исчезает из-за изменения
  // внешнего экранного отступа визуальной кисти.
  window.isRouteMarkerMaskedBySettlement = function(position, area) {
    if (!position || !area) return false;
    // Проверяем положение центра маркера только по стабильной геометрии.
    // Экранное расширение на 16/28 px меняет охват в координатах мира при
    // zoom и из-за этого ошибочно прячет маркеры рядом с поселением.
    const polygon = getSettlementMarkerMaskPolygon(area);
    return polygon.length >= 3 && pointInSettlement(position, polygon);
  };

  function splitRoutePathOutsideSettlement(path, polygon) {
    if (!Array.isArray(path) || path.length < 2) return [];
    const result = [];
    let current = [];
    let hadInsidePoint = false;
    const pushCurrent = () => {
      if (current.length >= 2) result.push(current);
      current = [];
    };

    for (let i = 1; i < path.length; i++) {
      const a = map.latLngToLayerPoint(path[i - 1]);
      const b = map.latLngToLayerPoint(path[i]);
      const distance = a.distanceTo(b);
      const steps = Math.max(1, Math.ceil(distance / 2));
      for (let step = 0; step <= steps; step++) {
        if (i > 1 && step === 0) continue;
        const t = step / steps;
        const sample = map.layerPointToLatLng(L.point(
          a.x + (b.x - a.x) * t,
          a.y + (b.y - a.y) * t
        ));
        const inside = pointInSettlement(sample, polygon);
        if (inside) {
          hadInsidePoint = true;
          pushCurrent();
        } else {
          if (!current.length || current[current.length - 1].distanceTo(sample) > 0.05) {
            current.push(sample);
          }
        }
      }
    }
    pushCurrent();
    return { paths: result, changed: hadInsidePoint };
  }

  function hideRouteDashesInsideSettlement(area, preserveExisting = false) {
    if (!preserveExisting) restoreRouteLayersForSettlement();
    if (!area || !Array.isArray(area.points)) return;

    // Линия обрезается по внешнему краю кисти. Для круглых жетонов
    // добавляем запас по радиусу, чтобы их края тоже не заходили внутрь.
    const lineErasePolygon = getSettlementBrushErasePolygon(area, 1.5);
    const markerErasePolygon = getSettlementMarkerMaskPolygon(area);
    if (lineErasePolygon.length < 3 || markerErasePolygon.length < 3) return;

    const routeLayers = Array.isArray(window.routeRestMarkers) ? window.routeRestMarkers : [];
    routeLayers.forEach(function(layer) {
      if (!layer || !map.hasLayer(layer)) return;

      // Крестики и жетоны-привалы — отдельные маркеры, у них нет getLatLngs.
      if (typeof layer.getLatLng === "function") {
        const position = layer.getLatLng();
        if (!position || !pointInSettlement(position, markerErasePolygon)) return;
        if (typeof layer.setOpacity === "function") {
          if (!hiddenRouteLayers.some(item => item.layer === layer)) {
            const markerOpacity = typeof layer.options.opacity === "number" ? layer.options.opacity : 1;
            hiddenRouteLayers.push({ layer, markerOpacity });
          }
          layer.setOpacity(0);
        } else if (typeof layer.setStyle === "function") {
          if (!hiddenRouteLayers.some(item => item.layer === layer)) {
            const style = {
              opacity: typeof layer.options.opacity === "number" ? layer.options.opacity : 1,
              fillOpacity: typeof layer.options.fillOpacity === "number" ? layer.options.fillOpacity : 1
            };
            hiddenRouteLayers.push({ layer, style });
          }
          layer.setStyle({ opacity: 0, fillOpacity: 0 });
        }
        return;
      }

      if (typeof layer.getLatLngs !== "function" || typeof layer.setLatLngs !== "function") return;
      const original = layer.getLatLngs();
      const paths = [];
      const collectPaths = value => {
        if (!Array.isArray(value) || !value.length) return;
        if (value[0] && Number.isFinite(value[0].lat) && Number.isFinite(value[0].lng)) {
          paths.push(value);
        } else {
          value.forEach(collectPaths);
        }
      };
      collectPaths(original);
      if (!paths.length) return;

      let changed = false;
      const visiblePaths = [];
      paths.forEach(path => {
        const clipped = splitRoutePathOutsideSettlement(path, lineErasePolygon);
        if (clipped.changed) changed = true;
        visiblePaths.push(...clipped.paths);
      });
      if (!changed) return;

      if (!hiddenRouteLayers.some(item => item.layer === layer)) {
        hiddenRouteLayers.push({ layer, latlngs: original });
      }
      layer.setLatLngs(visiblePaths);
    });
  }
  window.hideRouteDashesInsideSettlement = hideRouteDashesInsideSettlement;

  function showSettlementOutline(area, opacity) {
    try {
      if (!area || !Array.isArray(area.points) || area.points.length < 3) return;
      // Если для города уже существует начатая или завершённая трасса,
      // не накладываем поверх неё статичную выбранную кисть при возврате
      // в редактор: она закрывает частичный прогресс анимации.
      const areaId = String(area.id);
      if (settlementTraceLayers.has(areaId) || settlementBrushTraceLayers.has(areaId)) return;

      if (shouldUseSettlementDryBrush(area)) {
        // Для отредактированного поселения клик лишь переводит
        // предварительную кисть в выбранное состояние. Геометрия
        // берётся из тех же brushPoints и не пересчитывается.
        removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
        removeSettlementLayer(settlementSelectedOutline); settlementSelectedOutline = null;
        settlementHoverPath = null;
        settlementSelectedPath = null;
        settlementHoverAreaId = null;
        settlementHoverArea = null;
        settlementSelectedArea = area;
        hideRouteDashesInsideSettlement(area);
        drawSettlementBrushSelected(area, Number.isFinite(opacity) ? opacity : 0.96);
        return;
      }

      // Старый способ остаётся для поселений, которые ещё не редактировали.
      const start = window.routeDestinationBoundaryPoint || area.points[0];
      const approach = window.routeDestinationApproachPoint || start;
      const path = settlementHoverPath && String(settlementHoverAreaId) === String(area.id)
        ? settlementHoverPath.slice()
        : getSettlementContourVariant(area, start, approach, false);
      if (path.length < 2) return;
      let pane = map.getPane("settlement-preview-pane");
      if (!pane) pane = map.createPane("settlement-preview-pane");
      pane.style.zIndex = "675";
      removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
      removeSettlementLayer(settlementSelectedOutline);
      settlementSelectedPath = path.slice();
      settlementSelectedArea = area;
      hideRouteDashesInsideSettlement(area);
      settlementSelectedOutline = makeTaperedSettlementPolygon(path, SETTLEMENT_TRACE_BASE_WIDTH, Number.isFinite(opacity) ? opacity : 0.95);
      if (settlementSelectedOutline) settlementSelectedOutline.addTo(map);
    } catch (error) { console.error("Ошибка выбранной обводки поселения:", error); }
  }
  window.showSettlementOutline = showSettlementOutline;

  function clearSettlementOutline() {
    settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
    settlementBrushSelectedLayers = removeSettlementBrushLayers(settlementBrushSelectedLayers);
    settlementBrushPreviewArea = null;
    settlementBrushSelectedArea = null;
    settlementBrushSelectedAreaId = null;
    removeSettlementLayer(settlementHoverOutline);
    removeSettlementLayer(settlementSelectedOutline);
    settlementHoverOutline = null;
    settlementSelectedOutline = null;
    settlementHoverPath = null;
    settlementSelectedPath = null;
    settlementSelectedArea = null;
    settlementHoverAreaId = null;
    settlementHoverArea = null;
    restoreRouteLayersForSettlement();
  }
  window.clearSettlementOutline = clearSettlementOutline;

  // Удаляет только уже нарисованную/анимируемую трассу указанного города.
  // В отличие от clearSettlementOutline, не трогает выбранные и промежуточные города.
  window.clearRouteDestinationSettlementTrace = function(id) {
    if (id == null) return;
    const key = String(id);

    const brushState = activeSettlementBrushTraces.get(key);
    if (brushState) {
      activeSettlementBrushTraces.delete(key);
      if (brushState.layers) removeSettlementBrushLayers(brushState.layers);
    }
    pausedSettlementBrushTraces.delete(key);
    const brushLayers = settlementBrushTraceLayers.get(key);
    if (brushLayers) removeSettlementBrushLayers(brushLayers);
    settlementBrushTraceLayers.delete(key);

    const traceLayer = settlementTraceLayers.get(id) || settlementTraceLayers.get(key);
    removeSettlementLayer(traceLayer);
    settlementTraceLayers.delete(id);
    settlementTraceLayers.delete(key);
    settlementTracePaths.delete(id);
    settlementTracePaths.delete(key);
    if (activeSettlementTrace && String(activeSettlementTrace.areaId) === key) {
      removeSettlementLayer(activeSettlementTrace.layer);
      activeSettlementTrace = null;
    }

    // Маски маршрута восстанавливаются общим clearSettlementOutline()
    // при подтверждении, возврате или отмене редактора. Здесь не трогаем
    // остальные города, чтобы не раскрыть их маршрутные участки преждевременно.
  };

  window.previewSettlementAt = function(point) {
    try {
      if (!window.routeMode) {
        settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
        settlementBrushPreviewArea = null;
        removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
        settlementHoverPath = null;
        settlementHoverAreaId = null;
        settlementHoverArea = null;
        // Если поселение уже выбрано для назначения маршрута, не показываем
        // пунктир поверх него и не восстанавливаем скрытые штрихи до очистки.
        if (!settlementBrushSelectedAreaId && !settlementSelectedOutline) restoreRouteLayersForSettlement();
        return;
      }

      const area = findSettlementAt(point);

      if (!area) {
        settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
        settlementBrushPreviewArea = null;
        removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
        settlementHoverPath = null;
        settlementHoverAreaId = null;
        settlementHoverArea = null;
        if (!settlementBrushSelectedAreaId && !settlementSelectedOutline) {
          restoreRouteLayersForSettlement();
          settlementContourVariant = null;
        }
        return;
      }

      // После выбора места назначения не переключаем обводку при движении
      // курсора: выбранная кисть остаётся на месте до завершения маршрута.
      if (settlementBrushSelectedAreaId || settlementSelectedOutline) return;

      if (shouldUseSettlementDryBrush(area)) {
        removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
        settlementHoverPath = null;
        settlementHoverAreaId = null;
        settlementHoverArea = null;
        // updateRouteLine пересоздаёт маршрутные слои при каждом движении мыши.
        // Поэтому обрезку нужно применять повторно к свежим слоям даже тогда,
        // когда курсор остаётся над тем же самым городом.
        hideRouteDashesInsideSettlement(area);
        if (!settlementBrushPreviewArea ||
            String(settlementBrushPreviewArea.id) !== String(area.id)) {
          drawSettlementBrushPreview(area);
        }
        return;
      }

      // При переходе с нового рендерера на старый сначала убираем кисть
      // и возвращаем стили маршрута, затем рисуем прежний контур.
      if (settlementBrushPreviewArea) {
        settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
        settlementBrushPreviewArea = null;
        restoreRouteLayersForSettlement();
      }

      const path = getSettlementContourVariant(area, point, point, false);
      if (path.length < 2) return;
      hideRouteDashesInsideSettlement(area);
      removeSettlementLayer(settlementHoverOutline);
      settlementHoverPath = path.slice();
      settlementHoverAreaId = area.id;
      settlementHoverArea = area;
      settlementHoverOutline = makeTaperedSettlementPolygon(path, SETTLEMENT_TRACE_BASE_WIDTH, 0.68);
      if (settlementHoverOutline) settlementHoverOutline.addTo(map);
    } catch (error) {
      console.error("Ошибка предварительной обводки поселения:", error);
      settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
      settlementBrushPreviewArea = null;
      removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
    }
  };

  function applySettlementBrushTraceProgress(state, progress) {
    if (!state || !Array.isArray(state.layers)) return;
    state.progress = Math.max(0, Math.min(1, progress));

    state.layers.forEach(layer => {
      if (!layer || !map.hasLayer(layer)) return;
      const revealAt = Number.isFinite(layer._settlementBrushRevealAt)
        ? layer._settlementBrushRevealAt
        : 0;
      const revealWindow = Number.isFinite(state.revealWindow) && state.revealWindow > 0
        ? state.revealWindow
        : 0.055;
      const local = Math.max(0, Math.min(1, (state.progress - revealAt) / revealWindow));
      const eased = local * local * (3 - 2 * local);
      const baseOpacity = Number.isFinite(layer._settlementBrushBaseOpacity)
        ? layer._settlementBrushBaseOpacity
        : (Number.isFinite(layer.options.opacity) ? layer.options.opacity : 1);
      const baseFillOpacity = Number.isFinite(layer._settlementBrushBaseFillOpacity)
        ? layer._settlementBrushBaseFillOpacity
        : (Number.isFinite(layer.options.fillOpacity) ? layer.options.fillOpacity : 1);

      layer._settlementBrushBaseOpacity = baseOpacity;
      layer._settlementBrushBaseFillOpacity = baseFillOpacity;
      layer.setStyle({
        opacity: baseOpacity * eased,
        fillOpacity: baseFillOpacity * eased
      });
    });
  }

  function animateSettlementDryBrushTrace(area, revealStartPoint = null) {
    pausedSettlementBrushTraces.delete(String(area.id));
    // Анимации разных поселений независимы: маршрут может дойти до
    // следующего города до того, как закончится росчерк предыдущего.
    const previousLayers = settlementBrushTraceLayers.get(String(area.id));
    if (previousLayers) removeSettlementBrushLayers(previousLayers);

    if (settlementBrushSelectedAreaId && String(settlementBrushSelectedAreaId) === String(area.id)) {
      settlementBrushSelectedLayers = removeSettlementBrushLayers(settlementBrushSelectedLayers);
      settlementBrushSelectedArea = null;
      settlementBrushSelectedAreaId = null;
    }

    revealStartPoint = revealStartPoint || null;
    const layers = createSettlementDryBrushLayers(area, 0.96, revealStartPoint);
    if (!layers.length) return;
    layers._settlementBrushRevealStartPoint = revealStartPoint;

    const path = getSettlementDryBrushPath(area);
    const screenLength = path.reduce((sum, point, index) => {
      return index ? sum + point.distanceTo(path[index - 1]) : sum;
    }, 0);
    // Скорость продолжает темп последнего участка маршрута:
    // один шаг пунктира (штрих + промежуток = 18 px) за текущий интервал.
    // Обводка проходит половину периметра одновременно в двух направлениях.
    const halfContourLength = screenLength / 2;
    const dashStep = Number(window.routeLineDashStep) || 18;
    const revealFadeDuration = Number(window.routeLineRevealFadeDuration) || 220;
    const minimumDashDelay = Number(window.routeLineMinimumDashDelay) || 95;
    const routeDashInterval = Math.max(
      minimumDashDelay,
      Number(window.settlementTraceDashInterval) || minimumDashDelay
    );
    // Обводка примерно на 22% быстрее последнего интервала маршрута.
    // Скорость нормализуется по той же средней точке зума, что и маршрут.
    const zoomSpeedMultiplier = typeof window.getRouteZoomSpeedMultiplier === "function"
      ? window.getRouteZoomSpeedMultiplier()
      : 1;
    const dashInterval = routeDashInterval * 0.65 * zoomSpeedMultiplier;
    const duration = Math.max(
      revealFadeDuration,
      (halfContourLength / dashStep) * dashInterval + revealFadeDuration
    );
    const state = {
      area,
      layers,
      startedAt: performance.now(),
      duration,
      progress: 0,
      revealWindow: Math.min(1, (dashStep * 1.5) / Math.max(1, halfContourLength)),
      completionProgress: getSettlementDryBrushCompletionProgress(area, revealStartPoint, dashStep)
    };

    layers.forEach(layer => {
      layer._settlementBrushBaseOpacity =
        Number.isFinite(layer.options.opacity) ? layer.options.opacity : 1;
      layer._settlementBrushBaseFillOpacity =
        Number.isFinite(layer.options.fillOpacity) ? layer.options.fillOpacity : 1;
    });

    settlementBrushTraceLayers.set(String(area.id), layers);
    activeSettlementBrushTraces.set(String(area.id), state);
    applySettlementBrushTraceProgress(state, 0);

    function frame(now) {
      if (activeSettlementBrushTraces.get(String(area.id)) !== state) return;
      // Линейное раскрытие сохраняет постоянную скорость последнего штриха маршрута.
      const progress = Math.max(0, Math.min(1, (now - state.startedAt) / state.duration));
      const completed = progress >= state.completionProgress;
      const visibleProgress = completed ? state.completionProgress : progress;
      applySettlementBrushTraceProgress(state, visibleProgress);

      if (!completed) {
        requestAnimationFrame(frame);
      } else {
        activeSettlementBrushTraces.delete(String(area.id));
        console.log("Обводка поселения: анимация сухой кисти завершена", area.id);
      }
    }

    requestAnimationFrame(frame);
    console.log("Обводка поселения: анимация сухой кисти началась", area.id);
  }

  function animateSettlementTrace(area, boundaryPoint = null, approachPoint = null) {
    try {
      // Для каждого поселения передаём собственную точку входа: у каждого
      // города на маршруте она своя, а не только у конечного поселения.
      boundaryPoint = boundaryPoint || window.routeDestinationBoundaryPoint || null;
      approachPoint = approachPoint || boundaryPoint;
      if (shouldUseSettlementDryBrush(area)) {
        animateSettlementDryBrushTrace(area, boundaryPoint);
        return;
      }
      // Статичная выбранная кисть нужна для этапа наведения/клика.
      // При старте пока ещё старой анимации убираем её, чтобы не перекрывать росчерк.
      if (settlementBrushSelectedAreaId && String(settlementBrushSelectedAreaId) === String(area.id)) {
        settlementBrushSelectedLayers = removeSettlementBrushLayers(settlementBrushSelectedLayers);
        settlementBrushSelectedArea = null;
        settlementBrushSelectedAreaId = null;
      }
      const startPoint = boundaryPoint;
      if (!startPoint) return;
      const contour = getSettlementContourVariant(
        area,
        startPoint,
        approachPoint || startPoint,
        true
      );
      if (contour.length < 2) return;
      const previousTrace = settlementTraceLayers.get(area.id);
      removeSettlementLayer(previousTrace);
      removeSettlementLayer(settlementSelectedOutline);
      settlementSelectedOutline = null;

      let trace = makeTaperedSettlementPolygon([contour[0], contour[0], contour[1]], SETTLEMENT_TRACE_BASE_WIDTH, 1);
      if (!trace) return;
      trace.addTo(map);
      settlementTraceLayers.set(area.id, trace);
      settlementTracePaths.set(area.id, [contour[0], contour[0], contour[1]]);
      activeSettlementTrace = {
        areaId: area.id,
        layer: trace,
        area,
        contour: contour.slice()
      };

      let layerPoints = contour.map(point => map.latLngToLayerPoint(point));
      const lengths = [];
      let totalLength = 0;
      for (let i = 1; i < layerPoints.length; i++) {
        const len = layerPoints[i - 1].distanceTo(layerPoints[i]);
        lengths.push(len); totalLength += len;
      }
      if (totalLength < 1) return;
      const traceZoomSpeedMultiplier = typeof window.getRouteZoomSpeedMultiplier === "function"
        ? window.getRouteZoomSpeedMultiplier() : 1;
      const duration = Math.max(1200, Math.min(6000, totalLength * 2.8 * traceZoomSpeedMultiplier));
      const startedAt = performance.now();

      // Четыре темповых участка по пройденному расстоянию:
      // 1) первая треть — обычная скорость;
      // 2) короткое, но более заметное замедление;
      // 3) небольшой участок примерно в 1.5 раза быстрее начального;
      // 4) сильное плавное ускорение до самого острого конца.
      // Доли времени подобраны отдельно от долей расстояния, чтобы
      // скорость действительно ощущалась разной, а не просто менялась формально.
      function getTraceDistanceProgress(timeProgress) {
        const t1 = 0.35, t2 = 0.57, t3 = 0.68;
        const d1 = 0.33, d2 = 0.39, d3 = 0.54;
        if (timeProgress <= t1) return (timeProgress / t1) * d1;
        if (timeProgress <= t2) return d1 + ((timeProgress - t1) / (t2 - t1)) * (d2 - d1);
        if (timeProgress <= t3) return d2 + ((timeProgress - t2) / (t3 - t2)) * (d3 - d2);
        const fast = (timeProgress - t3) / (1 - t3);
        return d3 + (1 - d3) * (1 - Math.pow(1 - fast, 3));
      }

      function frame(now) {
        if (!activeSettlementTrace || String(activeSettlementTrace.areaId) !== String(area.id)) return;
        trace = activeSettlementTrace.layer;
        if (!trace || !map.hasLayer(trace)) return;
        // Перепроецируем линию на каждом кадре: её толщина остаётся
        // равной толщине маршрутной линии даже после смены масштаба.
        layerPoints = contour.map(point => map.latLngToLayerPoint(point));
        const timeProgress = Math.min(1, (now - startedAt) / duration);
        const progress = getTraceDistanceProgress(timeProgress);
        let remaining = totalLength * progress;
        const drawn = [contour[0]];
        for (let i = 0; i < lengths.length; i++) {
          if (remaining >= lengths[i]) { drawn.push(contour[i + 1]); remaining -= lengths[i]; }
          else {
            if (remaining > 0 && lengths[i] > 0.001) {
              const t = remaining / lengths[i], a = layerPoints[i], b = layerPoints[i+1];
              drawn.push(map.layerPointToLatLng(L.point(a.x+(b.x-a.x)*t, a.y+(b.y-a.y)*t)));
            }
            break;
          }
        }
        const next = makeTaperedSettlementPolygon(drawn, SETTLEMENT_TRACE_BASE_WIDTH, 1);
        if (next) {
          const latlngs = next.getLatLngs();
          trace.setLatLngs(latlngs);
          trace.setStyle({stroke:false, fill:true, fillColor:"#171512", fillOpacity:1});
          settlementTracePaths.set(area.id, drawn.slice());
        }
        if (progress < 1) requestAnimationFrame(frame);
        else {
          activeSettlementTrace = null;
          console.log("Обводка поселения: анимация росчерка завершена", area.id);
        }
      }
      requestAnimationFrame(frame);
      console.log("Обводка поселения: анимация чёрного сужающегося росчерка началась", area.id);
    } catch (error) {
      console.error("Диагностика: ошибка анимации контура поселения", error);
    }
  }

  // Пересобираем контуры при смене масштаба. Все ширины заданы в экранных
  // пикселях, как у маршрутного штриха, поэтому геометрия ленты должна
  // пересчитываться после zoomend, а не масштабироваться вместе с картой.
  map.on("zoomend", function() {
    if (window.settlementContourEditorActive) drawSettlementContourEditorPreview();
    if (settlementBrushPreviewArea) drawSettlementBrushPreview(settlementBrushPreviewArea);
    if (settlementBrushSelectedArea) {
      const selectedArea = settlementBrushSelectedArea;
      settlementBrushSelectedLayers = removeSettlementBrushLayers(settlementBrushSelectedLayers);
      settlementBrushSelectedLayers = createSettlementDryBrushLayers(selectedArea, 0.96);
    }
    if (settlementHoverPath && settlementHoverOutline && settlementHoverArea && settlementContourVariant) {
      settlementHoverPath = makeRandomizedSettlementContour(
        settlementHoverArea, settlementContourVariant.startPoint, settlementContourVariant.approachPoint
      );
      settlementContourVariant.path = settlementHoverPath.slice();
      removeSettlementLayer(settlementHoverOutline);
      settlementHoverOutline = makeTaperedSettlementPolygon(settlementHoverPath, SETTLEMENT_TRACE_BASE_WIDTH, 0.68);
      if (settlementHoverOutline) settlementHoverOutline.addTo(map);
    }
    if (settlementSelectedPath && settlementSelectedOutline) {
      if (settlementSelectedArea && settlementContourVariant && String(settlementContourVariant.areaId) === String(settlementSelectedArea.id)) {
        settlementSelectedPath = makeRandomizedSettlementContour(
          settlementSelectedArea, settlementContourVariant.startPoint, settlementContourVariant.approachPoint
        );
        settlementContourVariant.path = settlementSelectedPath.slice();
      }
      removeSettlementLayer(settlementSelectedOutline);
      settlementSelectedOutline = makeTaperedSettlementPolygon(settlementSelectedPath, SETTLEMENT_TRACE_BASE_WIDTH, 0.95);
      if (settlementSelectedOutline) settlementSelectedOutline.addTo(map);
    }
    // Пересобираем кистевые обводки в новом масштабе, сохраняя текущий
    // прогресс анимации. Завершённые обводки остаются полностью видимыми.
    settlementBrushTraceLayers.forEach(function(oldLayers, id) {
      const area = (window.settlementAreas || []).find(item => String(item.id) === String(id));
      if (!area) return;
      const revealStartPoint = oldLayers._settlementBrushRevealStartPoint || null;
      removeSettlementBrushLayers(oldLayers);
      const newLayers = createSettlementDryBrushLayers(area, 0.96, revealStartPoint);
      newLayers._settlementBrushRevealStartPoint = revealStartPoint;
      settlementBrushTraceLayers.set(String(id), newLayers);

      const activeBrushTrace = activeSettlementBrushTraces.get(String(id));
      const pausedBrushTrace = pausedSettlementBrushTraces.get(String(id));
      if (activeBrushTrace) {
        activeBrushTrace.layers = newLayers;
        applySettlementBrushTraceProgress(activeBrushTrace, activeBrushTrace.progress);
      } else if (pausedBrushTrace) {
        pausedBrushTrace.layers = newLayers;
        applySettlementBrushTraceProgress(pausedBrushTrace, pausedBrushTrace.progress);
      } else {
        newLayers.forEach(layer => {
          const opacity = Number.isFinite(layer.options.opacity) ? layer.options.opacity : 1;
          const fillOpacity = Number.isFinite(layer.options.fillOpacity) ? layer.options.fillOpacity : 1;
          layer.setStyle({ opacity, fillOpacity });
        });
      }
    });

    settlementTracePaths.forEach(function(path, id) {
      const oldLayer = settlementTraceLayers.get(id);
      removeSettlementLayer(oldLayer);
      const newLayer = makeTaperedSettlementPolygon(path, SETTLEMENT_TRACE_BASE_WIDTH, 1);
      if (newLayer) {
        newLayer.addTo(map);
        settlementTraceLayers.set(id, newLayer);
        if (activeSettlementTrace && String(activeSettlementTrace.areaId) === String(id)) {
          activeSettlementTrace.layer = newLayer;
        }
      }
    });
  });

  // Находим ближайшую точку ВИДИМОГО контура сухой кисти к последнему
  // участку подхода маршрута. Геометрическая граница area.points и
  // визуальная brushPoints могут отличаться на несколько экранных пикселей.
  function getVisualBrushContact(area, approachPoint, boundaryPoint) {
    if (!area || !approachPoint || !boundaryPoint || !shouldUseSettlementDryBrush(area)) return null;
    const zoomScale = map.getZoomScale(map.getZoom(), 0);
    const brushScale = Math.pow(zoomScale, 0.43);
    // getSettlementDryBrushPath — это ось мазков, а не их внешний край.
    // Основной мазок имеет ширину до 4.65 * brushScale px, поэтому для
    // контакта берём его внешнюю кромку, а не заставляем жетон доходить
    // до середины уже нарисованной кисти.
    const path = getSettlementBrushErasePolygon(area, 2.4 * brushScale)
      .map(point => map.latLngToLayerPoint(point));
    if (path.length < 3) return null;
    path.push(path[0]);
    const a = map.latLngToLayerPoint(approachPoint);
    const b = map.latLngToLayerPoint(boundaryPoint);
    const dx = b.x - a.x, dy = b.y - a.y;
    const routeLengthSq = dx * dx + dy * dy;
    if (routeLengthSq < 0.0001) return null;
    let best = null;
    const clamp01 = value => Math.max(0, Math.min(1, value));
    const consider = (routeT, contourPoint) => {
      const t = clamp01(routeT);
      const routePoint = L.point(a.x + dx * t, a.y + dy * t);
      const gap = routePoint.distanceTo(contourPoint);
      if (!best || gap < best.gap - 0.001 ||
          (Math.abs(gap - best.gap) <= 0.001 && t < best.routeT)) {
        best = { gap, routeT: t, routePoint, contourPoint };
      }
    };
    for (let i = 1; i < path.length; i++) {
      const c = path[i - 1], d = path[i];
      const ex = d.x - c.x, ey = d.y - c.y;
      const denom = dx * ey - dy * ex;
      const acx = c.x - a.x, acy = c.y - a.y;
      if (Math.abs(denom) > 0.000001) {
        const t = (acx * ey - acy * ex) / denom;
        const u = (acx * dy - acy * dx) / denom;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
          const intersection = L.point(c.x + ex * u, c.y + ey * u);
          consider(t, intersection);
          continue;
        }
      }
      // Проекции обоих концов сегмента контура на маршрут.
      [c, d].forEach(point => {
        const t = clamp01(((point.x - a.x) * dx + (point.y - a.y) * dy) / routeLengthSq);
        consider(t, point);
      });
      // Проекции концов маршрута на сегмент контура.
      const contourLengthSq = ex * ex + ey * ey;
      if (contourLengthSq > 0.0001) {
        [a, b].forEach((point, index) => {
          const u = clamp01(((point.x - c.x) * ex + (point.y - c.y) * ey) / contourLengthSq);
          const projected = L.point(c.x + ex * u, c.y + ey * u);
          consider(index, projected);
        });
      }
    }
    // Если контур оказался далеко от подходящего отрезка, не подменяем
    // исходную точку случайной ближайшей частью города.
    if (!best || best.gap > 24) return null;
    return {
      boundaryPoint: map.layerPointToLatLng(best.contourPoint),
      routePoint: map.layerPointToLatLng(best.routePoint),
      gap: best.gap
    };
  }

  // Каждое поселение на подтверждённом маршруте начинает обводиться
  // отдельно — в момент касания видимой границы, а не условной точки
  // исходного полигона поселения.
  let settlementTraceWaitTimers = [];
  let settlementTraceWaitToken = 0;
  // Поселения, чья обводка была прервана открытием редактора.
  // При следующем подтверждении их анимация запускается заново,
  // даже если маршрутная линия уже прошла соответствующую границу.
  const interruptedSettlementTraceIds = new Set();
  window.cancelPendingRouteSettlementTraces = function() {
    settlementTraceWaitTimers.forEach(timer => clearTimeout(timer));
    settlementTraceWaitTimers = [];
    settlementTraceWaitToken++;
  };
  window.cancelActiveRouteSettlementAnimations = function() {
    // При открытии редактора завершаем только ВИЗУАЛЬНО текущие обводки:
    // на время редактирования город должен оставаться полностью обведённым.
    // ID сохраняем, чтобы после повторного подтверждения обводка заново
    // стартовала с начала, если этот город всё ещё присутствует в маршруте.
    activeSettlementBrushTraces.forEach((state, id) => {
      interruptedSettlementTraceIds.add(String(id));
      applySettlementBrushTraceProgress(state, state.completionProgress || 1);
      activeSettlementBrushTraces.delete(id);
      pausedSettlementBrushTraces.delete(String(id));
    });
    if (activeSettlementTrace) {
      const interrupted = activeSettlementTrace;
      interruptedSettlementTraceIds.add(String(interrupted.areaId));
      if (interrupted.area && Array.isArray(interrupted.contour) && interrupted.contour.length >= 2) {
        const completeLayer = makeTaperedSettlementPolygon(
          interrupted.contour, SETTLEMENT_TRACE_BASE_WIDTH, 1
        );
        if (completeLayer) {
          removeSettlementLayer(interrupted.layer);
          completeLayer.addTo(map);
          settlementTraceLayers.set(interrupted.areaId, completeLayer);
          settlementTracePaths.set(interrupted.areaId, interrupted.contour.slice());
        }
      }
      activeSettlementTrace = null;
    }
  };

  // При фактическом прибытии в конечный город гарантируем, что пауза
  // оставит на карте полностью завершённую обводку, даже если её анимация
  // ещё не успела закончиться во время короткого скрытого перехода.
  window.completeRouteSettlementOutline = function(area) {
    if (!area || area.id == null) return;
    const key = String(area.id);
    const brushState = activeSettlementBrushTraces.get(key);
    if (brushState) {
      applySettlementBrushTraceProgress(brushState, brushState.completionProgress || 1);
      activeSettlementBrushTraces.delete(key);
      pausedSettlementBrushTraces.delete(key);
      return;
    }
    if (activeSettlementTrace && String(activeSettlementTrace.areaId) === key) {
      const active = activeSettlementTrace;
      if (active.area && Array.isArray(active.contour) && active.contour.length >= 2) {
        const completeLayer = makeTaperedSettlementPolygon(
          active.contour, SETTLEMENT_TRACE_BASE_WIDTH, 1
        );
        if (completeLayer) {
          removeSettlementLayer(active.layer);
          completeLayer.addTo(map);
          settlementTraceLayers.set(key, completeLayer);
          settlementTracePaths.set(key, active.contour.slice());
        }
      }
      activeSettlementTrace = null;
      return;
    }
    if (settlementBrushSelectedAreaId && String(settlementBrushSelectedAreaId) === key &&
        settlementBrushSelectedLayers.length) {
      const completedLayers = settlementBrushSelectedLayers;
      settlementBrushTraceLayers.set(key, completedLayers);
      settlementBrushSelectedLayers = [];
      settlementBrushSelectedArea = null;
      settlementBrushSelectedAreaId = null;
      return;
    }
    if (settlementSelectedArea && String(settlementSelectedArea.id) === key &&
        Array.isArray(settlementSelectedPath) && settlementSelectedPath.length >= 2) {
      const completedLayer = makeTaperedSettlementPolygon(
        settlementSelectedPath, SETTLEMENT_TRACE_BASE_WIDTH, 1
      );
      if (completedLayer) {
        removeSettlementLayer(settlementSelectedOutline);
        completedLayer.addTo(map);
        settlementTraceLayers.set(key, completedLayer);
        settlementTracePaths.set(key, settlementSelectedPath.slice());
      }
      settlementSelectedOutline = null;
      settlementSelectedPath = null;
      settlementSelectedArea = null;
      return;
    }
    if (!settlementBrushTraceLayers.has(key) && !settlementTraceLayers.has(key)) {
      if (shouldUseSettlementDryBrush(area)) {
        const completedLayers = createSettlementDryBrushLayers(area, 0.96);
        if (completedLayers.length) settlementBrushTraceLayers.set(key, completedLayers);
      } else {
        const start = window.routeDestinationBoundaryPoint || area.points[0];
        const approach = window.routeDestinationApproachPoint || start;
        const contour = getSettlementContourVariant(area, start, approach, false);
        const completedLayer = makeTaperedSettlementPolygon(contour, SETTLEMENT_TRACE_BASE_WIDTH, 1);
        if (completedLayer) {
          completedLayer.addTo(map);
          settlementTraceLayers.set(key, completedLayer);
          settlementTracePaths.set(key, contour.slice());
        }
      }
    }
  };

  // После перезагрузки восстанавливаем только обводку поселения,
  // внутри которого отряд находится в данный момент. Ранее пройденные
  // поселения повторно не создаём.
  window.restoreStaticSettlementOutlinesAfterReload = function(state = null) {
    if (!Array.isArray(routePoints) || routePoints.length < 2) {
      window._restoreStaticSettlementOutlinesPending = true;
      return;
    }
    if (!window.settlementAreasLoaded) {
      window._restoreStaticSettlementOutlinesPending = true;
      return;
    }

    const movement = state || window.partyPlaybackState;
    const distance = movement && typeof window.getPartyPlaybackDistance === "function"
      ? window.getPartyPlaybackDistance(movement, window.getSynchronizedRouteNow())
      : Math.max(0, Number(partyPlaybackDistance) || 0);
    const intervals = getRouteSettlementTransitIntervals(routePoints);
    const currentInterval = intervals.find(interval => {
      const start = Math.max(0, Number(interval.start) || 0);
      const end = Math.max(start, Number(interval.end) || start);
      return distance >= start - 0.001 && distance < end - 0.001;
    }) || null;

    const terminalPaused = movement && typeof window.isTerminalSettlementPaused === "function" &&
      window.isTerminalSettlementPaused(movement);
    const currentIds = new Set();
    if (currentInterval && currentInterval.settlementId != null) {
      currentIds.add(String(currentInterval.settlementId));
    }
    if (movement && movement.status === "paused" && movement.intermediateSettlementReached &&
        movement.intermediateSettlementId != null) {
      currentIds.add(String(movement.intermediateSettlementId));
    }
    if (terminalPaused && window.routeDestinationCityId != null) {
      currentIds.add(String(window.routeDestinationCityId));
    }

    // Резервно определяем только поселение под остановившимся маркером.
    const markerFallbackArea = !currentIds.size && movement && movement.status === "paused" && partyMarker
      ? (window.settlementAreas || []).find(area =>
          Array.isArray(area.points) && area.points.length >= 3 &&
          typeof window.pointInSettlement === "function" &&
          window.pointInSettlement(partyMarker.getLatLng(), area.points)
        ) || null
      : null;
    if (markerFallbackArea && markerFallbackArea.id != null) {
      currentIds.add(String(markerFallbackArea.id));
    }

    let missingCurrentArea = false;
    currentIds.forEach(id => {
      const area = (window.settlementAreas || []).find(item => String(item.id) === id);
      if (area && typeof window.completeRouteSettlementOutline === "function") {
        window.completeRouteSettlementOutline(area);
      } else {
        missingCurrentArea = true;
      }
    });

    // Статичные контуры будущих поселений восстанавливаются отдельно по
    // оставшейся части маршрута; уже пройденные поселения в список не входят.
    if (typeof refreshRouteIntermediateCityOutlines === "function") {
      refreshRouteIntermediateCityOutlines();
    }

    const markerInsideSettlement = Boolean(currentInterval || markerFallbackArea || terminalPaused ||
      (movement && movement.status === "paused" && movement.intermediateSettlementReached));
    if (markerInsideSettlement) {
      window.partyMarkerHiddenForSettlementExit = true;
      if (partyMarker && partyMarker._icon) {
        partyMarker._icon.style.transition = "none";
        partyMarker._icon.style.opacity = "0";
        partyMarker._icon.style.pointerEvents = "none";
      }
    }
    window._restoreStaticSettlementOutlinesPending = missingCurrentArea;
  };

  // Рассчитывает порог скрытия жетона отдельно от анимации обводки.
  // Повторный расчёт нужен после асинхронной загрузки областей и при восстановлении маршрута.
  window.updateTerminalMarkerHideDistance = function(routeData = null) {
    const data = routeData || window._pendingTerminalMarkerRouteData || {};
    const route = Array.isArray(window.routePoints) ? window.routePoints : [];
    const destinationId = data.destinationSettlementId != null
      ? String(data.destinationSettlementId)
      : (window.routeDestinationCityId != null ? String(window.routeDestinationCityId) : null);
    if (!destinationId || route.length < 2) return false;

    let boundaryIndex = -1;
    let boundaryPoint = null;
    let approachPoint = null;
    for (let i = 1; i < route.length; i++) {
      if (String(route[i]._routeSettlementId || '') === destinationId &&
          (getRouteSegmentMode(route[i]) === 'settlement-count-only' ||
           getRouteSegmentMode(route[i]) === 'settlement-zero')) {
        boundaryIndex = i;
        boundaryPoint = route[i];
        approachPoint = route[i - 1];
        break;
      }
    }
    if (boundaryIndex < 1 && data.destinationBoundaryPoint) {
      const target = L.latLng(Number(data.destinationBoundaryPoint.lat), Number(data.destinationBoundaryPoint.lng));
      let nearest = Infinity;
      for (let i = 1; i < route.length; i++) {
        const d = map.latLngToLayerPoint(route[i]).distanceTo(map.latLngToLayerPoint(target));
        if (d < nearest) {
          nearest = d;
          boundaryIndex = i;
          boundaryPoint = target;
          approachPoint = route[i - 1];
        }
      }
    }
    if (boundaryIndex < 1 || !boundaryPoint || !approachPoint) return false;

    let contactSegmentEndIndex = boundaryIndex;
    // При конечном городе внешняя точка кисти и начало скрытого перехода
    // сохранены двумя одинаковыми соседними узлами. Для повторного расчёта
    // берём реальный входящий отрезок перед этой парой, а не нулевой отрезок.
    if (boundaryIndex >= 2 &&
        map.latLngToLayerPoint(route[boundaryIndex - 1]).distanceTo(
          map.latLngToLayerPoint(route[boundaryIndex])
        ) < 0.01) {
      approachPoint = route[boundaryIndex - 2];
      boundaryPoint = route[boundaryIndex - 1];
      contactSegmentEndIndex = boundaryIndex - 1;
    }

    const area = (window.settlementAreas || []).find(item => String(item.id) === destinationId);
    if (!area) return false;

    let distance = window.getRouteTravelLength(route.slice(0, boundaryIndex + 1));
    const visualContact = getVisualBrushContact(area, approachPoint, boundaryPoint);
    if (visualContact) {
      distance = window.getRouteTravelLength(route.slice(0, contactSegmentEndIndex)) +
        window.getRouteTravelLength([approachPoint, visualContact.routePoint]);
    }
    if (!Number.isFinite(distance) || distance < 0) return false;

    window.routeTerminalMarkerHideDistance = distance;
    // Здесь только рассчитываем порог. Не вызываем локальные функции
    // управления маркером: эта функция может запускаться из обработчика
    // восстановления маршрута, находящегося в другой области видимости.
    // Текущая видимость будет обновлена штатным обработчиком состояния/тика.
    return true;
  };

  function waitForRouteRevealThenTraceSettlements(routeData) {
    settlementTraceWaitTimers.forEach(timer => clearTimeout(timer));
    settlementTraceWaitTimers = [];
    const waitToken = ++settlementTraceWaitToken;
    const route = Array.isArray(window.routePoints) ? window.routePoints.slice() : [];
    window._pendingTerminalMarkerRouteData = routeData || {};
    if (route.length < 2) return;
    window.updateTerminalMarkerHideDistance(routeData);
    const rawChangedFromIndex = Number(routeData.animationStartIndex);
    const changedFromIndex = Number.isFinite(rawChangedFromIndex)
      ? Math.max(0, Math.floor(rawChangedFromIndex)) : 0;

    const targets = [];
    const seenIds = new Set();
    const intermediateIds = Array.isArray(routeData.intermediateSettlementIds)
      ? routeData.intermediateSettlementIds.map(String) : [];
    const destinationId = routeData.destinationSettlementId != null
      ? String(routeData.destinationSettlementId) : null;
    const orderedIds = [...intermediateIds, ...(destinationId ? [destinationId] : [])];

    const startCityTransitIds = new Set(window.getRouteSettlementTransitIntervals(route)
      .filter(interval => Number(interval.start) <= 0.001 && interval.settlementId)
      .map(interval => String(interval.settlementId)));
    orderedIds.forEach(id => {
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);
      const isStartCity = startCityTransitIds.has(String(id));
      // Стартовый город уже обведён до открытия редактора. При выходе
      // из него сохраняем этот завершённый контур статичным: не добавляем
      // город в очередь анимаций и не удаляем его слой. Сам слой снимет
      // tickPartyPlayback только после пересечения внешней границы.
      if (isStartCity) return;
      let boundaryIndex = -1;
      let boundaryPoint = null;
      let approachPoint = null;

      // У промежуточных поселений входная точка помечена специальным
      // сегментом settlement-count-only и несёт ID своего поселения.
      for (let i = 1; i < route.length; i++) {
        if (String(route[i]._routeSettlementId || '') === id &&
            route[i]._routeSegmentMode === 'settlement-count-only') {
          boundaryIndex = i;
          boundaryPoint = route[i];
          approachPoint = route[i - 1];
          break;
        }
      }

      // Для конечного города запускаем обводку на ВНЕШНЕМ входе
      // визуальной кисти. В маршруте этот узел явно помечен как
      // settlement-count-only и расположен перед скрытым переходом
      // к внутренней границе area.points. Если искать ближайший узел
      // к destinationBoundaryPoint, мы получим внутреннюю границу:
      // линия там уже скрыта маской, поэтому визуальный запуск опаздывает.
      if (id === destinationId) {
        let outerEntryIndex = -1;
        for (let i = 1; i < route.length; i++) {
          if (String(route[i]._routeSettlementId || '') === id &&
              route[i]._routeSegmentMode === 'settlement-count-only') {
            outerEntryIndex = i;
            break;
          }
        }

        if (outerEntryIndex >= 1) {
          boundaryIndex = outerEntryIndex;
          boundaryPoint = route[outerEntryIndex];
          approachPoint = route[outerEntryIndex - 1];
        } else if (routeData.destinationBoundaryPoint) {
          // Совместимость со старыми маршрутами, в которых внешний вход
          // ещё не был отдельно размечен.
          const targetPoint = L.latLng(
            Number(routeData.destinationBoundaryPoint.lat),
            Number(routeData.destinationBoundaryPoint.lng)
          );
          let nearestDistance = Infinity;
          let nearestIndex = -1;
          for (let i = 1; i < route.length; i++) {
            const distance = map.latLngToLayerPoint(route[i]).distanceTo(
              map.latLngToLayerPoint(targetPoint)
            );
            if (distance < nearestDistance) {
              nearestDistance = distance;
              nearestIndex = i;
            }
          }
          if (nearestIndex >= 1) {
            boundaryIndex = nearestIndex;
            boundaryPoint = targetPoint;
            approachPoint = route[nearestIndex - 1] || (routeData.destinationApproachPoint
              ? L.latLng(Number(routeData.destinationApproachPoint.lat), Number(routeData.destinationApproachPoint.lng))
              : null);
          }
        }
      }

      let contactSegmentEndIndex = boundaryIndex;
      if (id === destinationId && boundaryIndex >= 2 &&
          map.latLngToLayerPoint(route[boundaryIndex - 1]).distanceTo(
            map.latLngToLayerPoint(route[boundaryIndex])
          ) < 0.01) {
        approachPoint = route[boundaryIndex - 2];
        boundaryPoint = route[boundaryIndex - 1];
        contactSegmentEndIndex = boundaryIndex - 1;
      }

      if (boundaryIndex < 1 || !boundaryPoint) {
        console.warn('Анимация поселения: не найдена точка входа на маршруте', id);
        return;
      }
      // Обычно поселения до начала изменённого участка остаются статичными.
      // Исключение — обводка, прерванная открытием редактора: если город
      // сохранился в маршруте, после подтверждения её нужно проиграть заново.
      if (boundaryIndex <= changedFromIndex &&
          !interruptedSettlementTraceIds.has(String(id))) return;

      let distance = window.getRouteTravelLength(route.slice(0, boundaryIndex + 1));
      const area = (window.settlementAreas || []).find(item => String(item.id) === id);
      if (!area) {
        console.warn('Анимация поселения: область пока не загружена', id);
        return;
      }
      const visualContact = getVisualBrushContact(area, approachPoint, boundaryPoint);
      if (visualContact) {
        // Время остановки линии рассчитывается по месту, где она касается
        // видимого мазка; сама обводка также стартует именно с этой точки.
        distance = window.getRouteTravelLength(route.slice(0, contactSegmentEndIndex)) +
          window.getRouteTravelLength([approachPoint, visualContact.routePoint]);
        boundaryPoint = visualContact.boundaryPoint;
      }
      if (id === destinationId) {
        // Маркер должен исчезнуть в той же точке визуального контакта,
        // а не позже — на внутренней геометрической границе города.
        window.routeTerminalMarkerHideDistance = distance;
      }
      // Для промежуточного поселения находим выходную внешнюю границу.
      // Внутренний путь между входом и выходом проходит по транзитным
      // сегментам и должен анимироваться параллельно сухой кисти.
      let pauseDistance = distance;
      if (id !== destinationId) {
        for (let i = boundaryIndex + 1; i < route.length; i++) {
          if (String(route[i]._routeSettlementId || '') === id &&
              route[i]._routeSegmentMode === 'settlement-count-only') {
            pauseDistance = window.getRouteTravelLength(route.slice(0, i + 1));
            break;
          }
        }
      }
      targets.push({ id, area, distance, pauseDistance, boundaryPoint, approachPoint });
    });

    targets.sort((a, b) => a.distance - b.distance);
    if (!targets.length) return;

    // Темп росчерка кисти синхронизирован с последним интервалом пунктира.
    const displayPoints = typeof window.createRouteDisplayPoints === 'function'
      ? window.createRouteDisplayPoints(route, []) : route;
    let screenLength = 0;
    for (let i = 1; i < displayPoints.length; i++) {
      screenLength += map.latLngToLayerPoint(displayPoints[i - 1]).distanceTo(
        map.latLngToLayerPoint(displayPoints[i])
      );
    }
    const dashStep = Number(window.routeLineDashStep) || 18;
    const minimumDashDelay = Number(window.routeLineMinimumDashDelay) || 95;
    const firstDashDelay = Number(window.routeLineFirstDashDelay) || 240;
    const dashAcceleration = Number(window.routeLineDashAcceleration) || 2;
    const zoomSpeedMultiplier = typeof window.getRouteZoomSpeedMultiplier === 'function'
      ? window.getRouteZoomSpeedMultiplier() : 1;
    const referenceLength = screenLength * zoomSpeedMultiplier;
    const finalDashIndex = Math.max(0, Math.floor((referenceLength - 2) / dashStep));
    window.settlementTraceDashInterval = Math.max(
      minimumDashDelay, firstDashDelay - finalDashIndex * dashAcceleration
    );

    // Рассчитываем длительность каждой городской обводки заранее.
    // Для промежуточных поселений часть этого времени будет перекрыта
    // прохождением скрытых транзитных сегментов внутри поселения.
    targets.forEach(target => {
      if (shouldUseSettlementDryBrush(target.area)) {
        const brushPath = getSettlementDryBrushPath(target.area);
        let contourLength = 0;
        for (let i = 1; i < brushPath.length; i++) {
          contourLength += brushPath[i - 1].distanceTo(brushPath[i]);
        }
        const halfContourLength = contourLength / 2;
        const dashStep = Number(window.routeLineDashStep) || 18;
        const revealFadeDuration = Number(window.routeLineRevealFadeDuration) || 220;
        const routeDashInterval = Math.max(
          Number(window.routeLineMinimumDashDelay) || 120,
          Number(window.settlementTraceDashInterval) || 120
        );
        const zoomSpeedMultiplier = typeof window.getRouteZoomSpeedMultiplier === 'function'
          ? window.getRouteZoomSpeedMultiplier() : 1;
        const dashInterval = routeDashInterval * 0.65 * zoomSpeedMultiplier;
        const baseTraceDuration = Math.max(
          revealFadeDuration,
          (halfContourLength / dashStep) * dashInterval + revealFadeDuration
        );
        const completionProgress = getSettlementDryBrushCompletionProgress(
          target.area, target.boundaryPoint, dashStep
        );
        target.traceDuration = baseTraceDuration * completionProgress;
      } else {
        const contour = getSettlementContourVariant(
          target.area, target.boundaryPoint, target.approachPoint, true
        );
        let contourLength = 0;
        for (let i = 1; i < contour.length; i++) {
          contourLength += map.latLngToLayerPoint(contour[i - 1]).distanceTo(
            map.latLngToLayerPoint(contour[i])
          );
        }
        target.traceDuration = Math.max(1200, Math.min(6000,
          contourLength * 2.8 * zoomSpeedMultiplier));
      }
    });

    if (typeof window.setRouteSettlementAnimationPauses === 'function') {
      window.setRouteSettlementAnimationPauses(targets
        // Конечный город не создаёт паузу: после него нет следующего
        // участка маршрута. Его контур только ожидает фактического прибытия
        // линии, поэтому скорость последнего участка остаётся обычной.
        .filter(target => target.id !== destinationId)
        .map(target => ({
          areaId: target.id,
          // Для промежуточных городов точка паузы — выходная граница.
          // Саму обводку запускаем по прежней входной точке.
          distance: target.pauseDistance,
          startDistance: target.distance,
          // Следующий участок начинается только после полного завершения
          // визуальной обводки, как и в уже исправленном сценарии.
          duration: Math.max(0, Number(target.traceDuration) || 0)
        })));
    }

    targets.forEach(target => {
      function check() {
        if (waitToken !== settlementTraceWaitToken) return;
        if (target.id === destinationId &&
            typeof window.isTerminalSettlementPaused === 'function' &&
            window.isTerminalSettlementPaused(window.partyPlaybackState)) {
          window.completeRouteSettlementOutline(target.area);
          return;
        }
        const restartInterruptedTrace = interruptedSettlementTraceIds.has(String(target.id));
        const delay = restartInterruptedTrace
          ? null
          : (typeof window.getRouteBoundaryArrivalDelay === 'function'
            ? window.getRouteBoundaryArrivalDelay(target.distance) : null);
        if (delay !== null && delay > 0) {
          const timer = setTimeout(check, Math.min(40, Math.max(12, delay)));
          settlementTraceWaitTimers.push(timer);
          return;
        }

        // Точка входа передаётся непосредственно анимации этого города;
        // глобальные координаты конечного поселения не подменяются.
        console.log('Обводка поселения: маршрут дошёл до границы, запускаем анимацию', {
          cityId: target.id,
          distance: target.distance,
          delayUntilBoundary: delay
        });
        // До этого момента промежуточный город показывается статичной кистью.
        // Убираем только его статичный слой, чтобы анимация была видна ровно
        // тогда, когда маршрут дошёл до его границы.
        removeRouteIntermediateCityOutline(target.id);
        // Убираем отметку до запуска: новая анимация уже отвечает за город.
        interruptedSettlementTraceIds.delete(String(target.id));
        animateSettlementTrace(target.area, target.boundaryPoint, target.approachPoint);
      }

      const timer = setTimeout(check, 20);
      settlementTraceWaitTimers.push(timer);
    });
  }

  // ============================================================
  // РЕДАКТОР ПОСТОЯННОЙ ГЕОМЕТРИИ СУХОЙ КИСТИ
  // Изменяет только area.brushPoints. area.points и механика игры
  // остаются нетронутыми.
  // ============================================================
  let settlementContourEditorAreaId = null;
  let settlementContourEditorPoints = [];
  let settlementContourEditorSelectedIndex = -1;
  let settlementContourEditorAddMode = false;
  let settlementContourEditorHandles = [];
  let settlementContourEditorBrushLayers = [];
  let settlementCenterEditMode = false;
  let settlementCenterMarker = null;

  function getSettlementEditorAreaLabel(area) {
    const customName = area.name || area.title || area.label;
    if (customName) return String(customName);
    if (area.type === "terrain") return "Труднопроходимая местность · " + String(area.id).slice(-6);
    const kind = area.type === "city" ? "Город" : area.type === "village" ? "Деревня" : "Поселение";
    return kind + " · " + String(area.id).slice(-6);
  }

  function refreshSettlementContourEditorOptions() {
    const select = document.getElementById("settlement-contour-area-select");
    if (!select) return;
    const previous = settlementContourEditorAreaId || select.value;
    const settlements = Array.isArray(window.settlementAreas) ? window.settlementAreas : [];
    const terrain = Array.isArray(window.terrainAreas) ? window.terrainAreas : [];
    const areas = [...settlements, ...terrain];
    select.innerHTML = "";
    areas.forEach(area => {
      const option = document.createElement("option");
      option.value = String(area.id);
      option.textContent = getSettlementEditorAreaLabel(area);
      select.appendChild(option);
    });
    if (areas.some(area => String(area.id) === String(previous))) select.value = String(previous);
    else if (areas.length) select.value = String(areas[0].id);
    select.disabled = areas.length === 0;
    const startButton = document.getElementById("settlement-contour-editor-start");
    if (startButton) startButton.disabled = areas.length === 0;
  }

  function simplifySettlementEditorPoints(points, tolerance = 8) {
    if (!Array.isArray(points) || points.length < 3) return [];
    const screenPoints = points.map(point => map.latLngToLayerPoint(point));
    let simplified = typeof L.LineUtil.simplify === "function"
      ? L.LineUtil.simplify(screenPoints, tolerance)
      : screenPoints;
    if (!Array.isArray(simplified) || simplified.length < 3) simplified = screenPoints;
    if (simplified.length > 3 && simplified[0].distanceTo(simplified[simplified.length - 1]) < 2) simplified = simplified.slice(0, -1);
    // На всякий случай убираем соседние почти совпадающие вершины.
    const cleaned = [];
    simplified.forEach(point => {
      if (!cleaned.length || cleaned[cleaned.length - 1].distanceTo(point) >= 2) cleaned.push(point);
    });
    if (cleaned.length > 3 && cleaned[0].distanceTo(cleaned[cleaned.length - 1]) < 2) cleaned.pop();
    return cleaned.map(point => {
      const latlng = map.layerPointToLatLng(point);
      return { lat: latlng.lat, lng: latlng.lng };
    });
  }

  function getSelectedSettlementContourEditorArea() {
    const id = String(settlementContourEditorAreaId);
    const settlement = (window.settlementAreas || []).find(area => String(area.id) === id);
    if (settlement) return settlement;
    return (window.terrainAreas || []).find(area => String(area.id) === id) || null;
  }

  function ensureSettlementContourEditorPane() {
    let pane = map.getPane("settlement-contour-editor-pane");
    if (!pane) pane = map.createPane("settlement-contour-editor-pane");
    pane.style.zIndex = "690";
    pane.style.pointerEvents = "auto";
    return pane;
  }

  function removeSettlementContourEditorVisuals() {
    settlementContourEditorHandles.forEach(marker => {
      if (marker && map.hasLayer(marker)) map.removeLayer(marker);
    });
    settlementContourEditorHandles = [];
    settlementContourEditorBrushLayers = removeSettlementBrushLayers(settlementContourEditorBrushLayers);
  }

  function drawSettlementContourEditorPreview() {
    settlementContourEditorBrushLayers = removeSettlementBrushLayers(settlementContourEditorBrushLayers);
    const area = getSelectedSettlementContourEditorArea();
    if (!area || settlementContourEditorPoints.length < 3) return;
    if (area.type === "terrain") {
      const polygon = L.polygon(settlementContourEditorPoints, {
        color: "#e5bd70",
        weight: 2,
        opacity: 0.95,
        fillColor: "#b18a4d",
        fillOpacity: 0.12,
        dashArray: "6 5",
        interactive: false
      }).addTo(map);
      settlementContourEditorBrushLayers.push(polygon);
      return;
    }
    const previewArea = { ...area, brushPoints: settlementContourEditorPoints };
    settlementContourEditorBrushLayers = createSettlementDryBrushLayers(previewArea, 0.98);
  }

  function setSettlementContourEditorStatus(message) {
    const status = document.getElementById("settlement-contour-editor-status");
    if (status) status.textContent = message;
    const removeButton = document.getElementById("settlement-contour-editor-remove");
    if (removeButton) removeButton.disabled = settlementContourEditorSelectedIndex < 0 || settlementContourEditorPoints.length <= 3;
    const saveButton = document.getElementById("settlement-contour-editor-save");
    if (saveButton) saveButton.disabled = settlementContourEditorPoints.length < 3;
    const addButton = document.getElementById("settlement-contour-editor-add");
    if (addButton) {
      addButton.textContent = settlementContourEditorAddMode ? "Добавление точек: включено" : "Добавить точки на карте";
      addButton.style.background = settlementContourEditorAddMode ? "#526044" : "#393027";
    }
  }

  function renderSettlementContourEditorHandles() {
    settlementContourEditorHandles.forEach(marker => {
      if (marker && map.hasLayer(marker)) map.removeLayer(marker);
    });
    settlementContourEditorHandles = [];
    settlementContourEditorPoints.forEach((point, index) => {
      const selected = index === settlementContourEditorSelectedIndex;
      ensureSettlementContourEditorPane();
      const marker = L.marker([point.lat, point.lng], {
        pane: "settlement-contour-editor-pane",
        draggable: true,
        keyboard: false,
        zIndexOffset: 1000,
        icon: L.divIcon({
          className: "settlement-contour-editor-handle-wrap",
          html: `<div style="width:${selected ? 18 : 14}px;height:${selected ? 18 : 14}px;border-radius:50%;background:${selected ? "#f0c76a" : "#f5eee0"};border:2px solid #211b16;box-shadow:0 1px 5px #000b;"></div>`,
          iconSize: [selected ? 22 : 18, selected ? 22 : 18],
          iconAnchor: [selected ? 11 : 9, selected ? 11 : 9]
        })
      });
      marker.on("click", event => {
        if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
        settlementContourEditorSelectedIndex = index;
        renderSettlementContourEditorHandles();
        setSettlementContourEditorStatus("Выбрана точка " + (index + 1) + " из " + settlementContourEditorPoints.length + ". Её можно перетащить или удалить.");
      });
      marker.on("drag", event => {
        const latlng = event.target.getLatLng();
        settlementContourEditorPoints[index] = { lat: latlng.lat, lng: latlng.lng };
      });
      marker.on("dragend", () => {
        const latlng = marker.getLatLng();
        settlementContourEditorPoints[index] = { lat: latlng.lat, lng: latlng.lng };
        drawSettlementContourEditorPreview();
        setSettlementContourEditorStatus("Точка " + (index + 1) + " перемещена. Не забудь сохранить контур.");
      });
      marker.addTo(map);
      settlementContourEditorHandles.push(marker);
    });
  }

  function refreshSettlementContourEditor() {
    drawSettlementContourEditorPreview();
    renderSettlementContourEditorHandles();
    setSettlementContourEditorStatus("Точек: " + settlementContourEditorPoints.length + ". Перетаскивай точки или включи добавление новых.");
  }

  function removeSettlementCenterMarker() {
    if (settlementCenterMarker && map.hasLayer(settlementCenterMarker)) map.removeLayer(settlementCenterMarker);
    settlementCenterMarker = null;
  }

  function renderSettlementCenterMarker() {
    removeSettlementCenterMarker();
    const area = getSelectedSettlementContourEditorArea();
    if (!area || area.type === "terrain" || !area.center || !Number.isFinite(Number(area.center.lat)) || !Number.isFinite(Number(area.center.lng))) return;
    const marker = L.marker([Number(area.center.lat), Number(area.center.lng)], {
      draggable: true,
      zIndexOffset: 1800,
      icon: L.divIcon({
        className: "settlement-center-editor-marker",
        html: '<div style="width:22px;height:22px;border-radius:50%;background:#e5b94f;border:3px solid #211b16;box-shadow:0 0 0 3px #f5e7bd99,0 2px 7px #000b;display:flex;align-items:center;justify-content:center;color:#211b16;font:bold 15px Georgia;">✦</div>',
        iconSize: [28, 28], iconAnchor: [14, 14]
      })
    }).addTo(map);
    marker.on("dragend", async function(event) {
      const p = event.target.getLatLng();
      const selected = getSelectedSettlementContourEditorArea();
      if (!selected || !pointInSettlement({ lat: p.lat, lng: p.lng }, selected.points || [])) {
        renderSettlementCenterMarker();
        setSettlementContourEditorStatus("Центр должен находиться внутри невидимой границы поселения.");
        return;
      }
      await saveSettlementCenter(selected, p);
    });
    settlementCenterMarker = marker;
  }

  async function saveSettlementCenter(area, latlng) {
    if (!area || area.type === "terrain") return;
    const center = { lat: Number(Number(latlng.lat).toFixed(7)), lng: Number(Number(latlng.lng).toFixed(7)) };
    if (!pointInSettlement(center, area.points || [])) {
      setSettlementContourEditorStatus("Нельзя поставить центр за пределами невидимой границы поселения.");
      return;
    }
    try {
      if (!window.dndFirebase || typeof window.dndFirebase.saveSettlementCenter !== "function") throw new Error("Firebase ещё не готов к сохранению центра");
      await window.dndFirebase.saveSettlementCenter(area.id, center);
      area.center = center;
      renderSettlementCenterMarker();
      setSettlementContourEditorStatus("Центр поселения сохранён. Координаты: " + center.lat + ", " + center.lng + ".");
    } catch (error) {
      console.error("Не удалось сохранить центр поселения:", error);
      setSettlementContourEditorStatus("Ошибка сохранения центра: " + error.message);
      alert("Не удалось сохранить центр поселения в Firebase: " + error.message);
    }
  }

  function toggleSettlementCenterEditMode() {
    const area = getSelectedSettlementContourEditorArea();
    if (!area || area.type === "terrain") {
      setSettlementContourEditorStatus("Центр можно задавать только для города или деревни.");
      return;
    }
    settlementCenterEditMode = !settlementCenterEditMode;
    const button = document.getElementById("settlement-center-edit-toggle");
    if (button) {
      button.textContent = settlementCenterEditMode ? "Завершить установку центра" : "Указать центр поселения";
      button.style.background = settlementCenterEditMode ? "#526044" : "#393027";
    }
    settlementContourEditorAddMode = false;
    setSettlementContourEditorStatus(settlementCenterEditMode
      ? "Режим установки центра включён. Нажми внутри невидимой границы поселения. Существующий центр можно перетащить."
      : "Режим установки центра выключен.");
  }

  function closeSettlementContourEditor() {
    window.settlementContourEditorActive = false;
    window.handleSettlementContourEditorMapClick = null;
    settlementContourEditorAddMode = false;
    settlementCenterEditMode = false;
    removeSettlementCenterMarker();
    settlementContourEditorSelectedIndex = -1;
    removeSettlementContourEditorVisuals();
    const panel = document.getElementById("settlement-contour-editor-controls");
    if (panel) panel.style.display = "none";
    const startButton = document.getElementById("settlement-contour-editor-start");
    if (startButton) startButton.textContent = "Открыть редактор контура";
    const status = document.getElementById("settlement-contour-editor-status");
    if (status) status.textContent = "Редактор закрыт.";
  }

  function openSettlementContourEditor() {
    if (!window.dndFirebase || !window.dndFirebase.isGameMaster) return;
    if (window.routeMode || window.routePendingConfirmation || window.settlementDrawingActive) {
      setSettlementContourEditorStatus("Сначала заверши или отмени прокладку маршрута/обводку области.");
      return;
    }
    const select = document.getElementById("settlement-contour-area-select");
    const areaId = select ? select.value : null;
    const area = [...(window.settlementAreas || []), ...(window.terrainAreas || [])]
      .find(item => String(item.id) === String(areaId));
    if (!area) {
      setSettlementContourEditorStatus("Сначала выбери область в списке.");
      return;
    }
    closeSettlementContourEditor();
    settlementContourEditorAreaId = String(area.id);
    if (area.type === "terrain") {
      // У зон местности храним только значимые вершины контура:
      // частые точки, полученные при обводке мышью, не дают заметной
      // визуальной точности, но сильно замедляют пересчёт маршрута.
      settlementContourEditorPoints = simplifySettlementEditorPoints(area.points || [], 8);
    } else {
      settlementContourEditorPoints = Array.isArray(area.brushPoints) && area.brushPoints.length >= 3
        ? area.brushPoints.map(point => ({ lat: Number(point.lat), lng: Number(point.lng) }))
        : simplifySettlementEditorPoints(area.points, 8);
    }
    settlementContourEditorSelectedIndex = -1;
    settlementContourEditorAddMode = false;
    window.settlementContourEditorActive = true;
    window.handleSettlementContourEditorMapClick = function(latlng) {
      if (!window.settlementContourEditorActive) return;
      const selectedArea = getSelectedSettlementContourEditorArea();
      if (settlementCenterEditMode) {
        if (!selectedArea || selectedArea.type === "terrain") return;
        if (!pointInSettlement({ lat: latlng.lat, lng: latlng.lng }, selectedArea.points || [])) {
          setSettlementContourEditorStatus("Точка находится за пределами поселения. Выбери место внутри невидимой границы.");
          return;
        }
        saveSettlementCenter(selectedArea, latlng);
        return;
      }
      if (!settlementContourEditorAddMode) return;
      const clickPoint = map.latLngToLayerPoint(latlng);
      let insertIndex = settlementContourEditorPoints.length;
      let nearestDistance = Infinity;
      if (settlementContourEditorPoints.length >= 2) {
        for (let i = 0; i < settlementContourEditorPoints.length; i++) {
          const nextIndex = (i + 1) % settlementContourEditorPoints.length;
          const a = map.latLngToLayerPoint(settlementContourEditorPoints[i]);
          const b = map.latLngToLayerPoint(settlementContourEditorPoints[nextIndex]);
          const dx = b.x - a.x, dy = b.y - a.y;
          const lengthSquared = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((clickPoint.x - a.x) * dx + (clickPoint.y - a.y) * dy) / lengthSquared));
          const projected = L.point(a.x + dx * t, a.y + dy * t);
          const distance = clickPoint.distanceTo(projected);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            insertIndex = nextIndex === 0 ? settlementContourEditorPoints.length : nextIndex;
          }
        }
      }
      settlementContourEditorPoints.splice(insertIndex, 0, { lat: latlng.lat, lng: latlng.lng });
      settlementContourEditorSelectedIndex = insertIndex;
      refreshSettlementContourEditor();
      setSettlementContourEditorStatus("Добавлена точка " + (insertIndex + 1) + " на ближайшем участке контура. Не забудь сохранить изменения.");
    };
    const panel = document.getElementById("settlement-contour-editor-controls");
    if (panel) panel.style.display = "flex";
    const startButton = document.getElementById("settlement-contour-editor-start");
    if (startButton) startButton.textContent = "Редактор открыт";
    refreshSettlementContourEditor();
    renderSettlementCenterMarker();
    const centerButton = document.getElementById("settlement-center-edit-toggle");
    if (centerButton) {
      centerButton.disabled = area.type === "terrain";
      centerButton.textContent = "Указать центр поселения";
      centerButton.style.background = "#393027";
    }
    setSettlementContourEditorStatus("Редактируется: " + getSettlementEditorAreaLabel(area) + ". Перетаскивай вершины; для новых включи добавление точек и нажимай на карту.");
  }

  async function saveSettlementContourEditor() {
    const area = getSelectedSettlementContourEditorArea();
    if (!area || settlementContourEditorPoints.length < 3) {
      setSettlementContourEditorStatus("Для сохранения нужно не меньше трёх точек.");
      return;
    }
    try {
      const cleanPoints = settlementContourEditorPoints.map(point => ({
        lat: Number(Number(point.lat).toFixed(7)),
        lng: Number(Number(point.lng).toFixed(7))
      }));
      if (area.type === "terrain") {
        if (typeof window.dndFirebase.saveTerrainPoints !== "function") {
          throw new Error("Firebase ещё не готов к сохранению местности");
        }
        await window.dndFirebase.saveTerrainPoints(area.id, cleanPoints);
        area.points = cleanPoints;
      } else {
        if (typeof window.dndFirebase.saveSettlementBrushPoints !== "function") {
          throw new Error("Firebase ещё не готов к сохранению контура");
        }
        await window.dndFirebase.saveSettlementBrushPoints(area.id, cleanPoints);
      }
      settlementContourEditorPoints = cleanPoints;
      drawSettlementContourEditorPreview();
      setSettlementContourEditorStatus(area.type === "terrain"
        ? "Контур местности сохранён."
        : "Контур сохранён. Он записан отдельно от невидимой области поселения.");
    } catch (error) {
      console.error("Не удалось сохранить геометрию кисти:", error);
      setSettlementContourEditorStatus("Ошибка сохранения: " + error.message);
      alert("Не удалось сохранить контур кисти в Firebase: " + error.message);
    }
  }

  function createSettlementToolbar() {
    if (window.settlementToolbar || !window.dndFirebase || !window.dndFirebase.isGameMaster) return;
    const toggle = document.createElement("button");
    toggle.id = "settlement-tools-toggle";
    toggle.type = "button";
    toggle.textContent = "✎";
    toggle.title = "Инструменты карты";
    toggle.setAttribute("aria-label", "Показать инструменты карты");
    toggle.setAttribute("aria-expanded", "false");
    toggle.style.cssText = `
      position:fixed;top:12px;right:12px;z-index:3501;
      width:40px;height:40px;padding:0;display:flex;align-items:center;justify-content:center;
      background:#211b16;color:#eee2c8;border:2px solid #d6b46a;border-radius:8px;
      box-shadow:0 3px 14px #0009;font:22px Georgia,serif;cursor:pointer;
    `;
    document.body.appendChild(toggle);
    window.settlementToolbarToggle = toggle;

    const toolbar = document.createElement("div");
    toolbar.id = "settlement-tools";
    toolbar.style.cssText = `
      position:fixed;top:58px;right:12px;z-index:3500;
      display:none;flex-direction:column;gap:7px;padding:10px;
      background:#211b16;color:#eee2c8;border:2px solid #d6b46a;
      border-radius:9px;box-shadow:0 3px 14px #0009;font:13px Georgia,serif;
      max-width:250px;max-height:calc(100vh - 70px);overflow-y:auto;
    `;
    toolbar.innerHTML = `
      <div style="font-weight:bold;text-align:center;">Области поселений</div>
      <button type="button" data-settlement-type="city">Обвести город</button>
      <button type="button" data-settlement-type="village">Обвести деревню</button>
      <button type="button" data-settlement-type="terrain">Обвести труднопроходимую местность</button>
      <button type="button" id="settlement-draw-cancel" disabled>Отменить обводку</button>
      <button type="button" id="settlement-brush-test-toggle">Тест кисти А: выключен</button>
      <div style="border-top:1px solid #756044;padding-top:7px;margin-top:2px;font-weight:bold;">Форма кисти</div>
      <select id="settlement-contour-area-select" style="width:100%;padding:6px;background:#eee2c8;color:#211b16;border:1px solid #756044;border-radius:4px;"></select>
      <button type="button" id="settlement-contour-editor-start">Открыть редактор контура</button>
      <div id="settlement-contour-editor-controls" style="display:none;flex-direction:column;gap:6px;">
        <button type="button" id="settlement-center-edit-toggle">Указать центр поселения</button>
        <button type="button" id="settlement-contour-editor-add">Добавить точки на карте</button>
        <button type="button" id="settlement-contour-editor-remove" disabled>Удалить выбранную точку</button>
        <button type="button" id="settlement-contour-editor-reset">Сбросить к границе поселения</button>
        <button type="button" id="settlement-contour-editor-save" disabled>Сохранить контур</button>
        <button type="button" id="settlement-contour-editor-close">Закрыть редактор</button>
        <div id="settlement-contour-editor-status" style="line-height:1.35;opacity:.9;">Редактор готов.</div>
      </div>
      <div id="settlement-tool-status" style="line-height:1.35;opacity:.85;">Выбери тип поселения, затем зажми кнопку мыши и обведи его.</div>
    `;
    document.body.appendChild(toolbar);
    window.settlementToolbar = toolbar;

    toggle.addEventListener("click", function() {
      const open = toolbar.style.display !== "none";
      toolbar.style.display = open ? "none" : "flex";
      toggle.textContent = open ? "✎" : "×";
      toggle.title = open ? "Показать инструменты карты" : "Скрыть инструменты карты";
      toggle.setAttribute("aria-label", toggle.title);
      toggle.setAttribute("aria-expanded", String(!open));
      toggle.style.background = open ? "#211b16" : "#443522";
    });

    toolbar.querySelectorAll("[data-settlement-type]").forEach(button => {
      button.style.cssText = "padding:7px;background:#393027;color:#eee2c8;border:1px solid #756044;border-radius:5px;";
      button.addEventListener("click", function() {
        beginSettlementDrawing(this.dataset.settlementType);
      });
    });
    const cancel = toolbar.querySelector("#settlement-draw-cancel");
    cancel.style.cssText = "padding:6px;background:#4a2924;color:#fff;border:1px solid #8d5146;border-radius:5px;";
    cancel.addEventListener("click", cancelSettlementDrawing);

    const brushToggle = toolbar.querySelector("#settlement-brush-test-toggle");
    brushToggle.style.cssText = "padding:7px;background:#393027;color:#eee2c8;border:1px solid #756044;border-radius:5px;";
    brushToggle.addEventListener("click", function() {
      settlementBrushTestEnabled = !settlementBrushTestEnabled;
      this.textContent = settlementBrushTestEnabled ? "Тест кисти А: включён" : "Тест кисти А: выключен";
      this.style.background = settlementBrushTestEnabled ? "#526044" : "#393027";
      // Убираем только графические слои теста; маршрутная механика остаётся нетронутой.
      settlementBrushPreviewLayers = removeSettlementBrushLayers(settlementBrushPreviewLayers);
      settlementBrushSelectedLayers = removeSettlementBrushLayers(settlementBrushSelectedLayers);
      settlementBrushPreviewArea = null;
      settlementBrushSelectedArea = null;
      settlementBrushSelectedAreaId = null;
      restoreRouteLayersForSettlement();
      removeSettlementLayer(settlementHoverOutline); settlementHoverOutline = null;
      removeSettlementLayer(settlementSelectedOutline); settlementSelectedOutline = null;
      if (settlementBrushTestEnabled) {
        setSettlementToolStatus("Тест сухой кисти А включён. Начни прокладку маршрута и наведи курсор на поселение.");
      } else {
        setSettlementToolStatus("Тест кисти выключен. Возвращён прежний способ отображения обводки.");
        if (window.routeMode && !routeFinished && lastCursorPosition && window.previewSettlementAt) {
          window.previewSettlementAt(lastCursorPosition);
        }
      }
    });

    const contourSelect = toolbar.querySelector("#settlement-contour-area-select");
    const editorStart = toolbar.querySelector("#settlement-contour-editor-start");
    const editorAdd = toolbar.querySelector("#settlement-contour-editor-add");
    const editorRemove = toolbar.querySelector("#settlement-contour-editor-remove");
    const editorReset = toolbar.querySelector("#settlement-contour-editor-reset");
    const editorSave = toolbar.querySelector("#settlement-contour-editor-save");
    const editorClose = toolbar.querySelector("#settlement-contour-editor-close");
    const centerToggle = toolbar.querySelector("#settlement-center-edit-toggle");
    [editorStart, editorAdd, editorRemove, editorReset, editorSave, editorClose, centerToggle].forEach(button => {
      button.style.cssText = "padding:7px;background:#393027;color:#eee2c8;border:1px solid #756044;border-radius:5px;";
    });
    editorStart.addEventListener("click", function() {
      if (window.settlementContourEditorActive) {
        closeSettlementContourEditor();
        return;
      }
      openSettlementContourEditor();
    });
    contourSelect.addEventListener("change", function() {
      if (window.settlementContourEditorActive) {
        closeSettlementContourEditor();
        openSettlementContourEditor();
      }
    });
    editorAdd.addEventListener("click", function() {
      if (!window.settlementContourEditorActive) return;
      settlementContourEditorAddMode = !settlementContourEditorAddMode;
      setSettlementContourEditorStatus(settlementContourEditorAddMode
        ? "Режим добавления включён: нажимай на карту, чтобы ставить новые точки."
        : "Режим добавления выключен. Теперь можно спокойно перетаскивать существующие точки.");
    });
    editorRemove.addEventListener("click", function() {
      if (settlementContourEditorSelectedIndex < 0 || settlementContourEditorPoints.length <= 3) return;
      const removedIndex = settlementContourEditorSelectedIndex;
      settlementContourEditorPoints.splice(removedIndex, 1);
      settlementContourEditorSelectedIndex = -1;
      refreshSettlementContourEditor();
      setSettlementContourEditorStatus("Точка " + (removedIndex + 1) + " удалена. Не забудь сохранить контур.");
    });
    editorReset.addEventListener("click", function() {
      const area = getSelectedSettlementContourEditorArea();
      if (!area) return;
      if (!confirm("Вернуть форму кисти к границе невидимой области поселения? Несохранённые изменения редактора будут потеряны.")) return;
      settlementContourEditorPoints = area.type === "terrain"
        ? (area.points || []).map(point => ({ lat: Number(point.lat), lng: Number(point.lng) }))
        : simplifySettlementEditorPoints(area.points, 8);
      settlementContourEditorSelectedIndex = -1;
      settlementContourEditorAddMode = false;
      refreshSettlementContourEditor();
      setSettlementContourEditorStatus("Форма восстановлена по исходной границе. Сохрани её, если результат подходит.");
    });
    editorSave.addEventListener("click", saveSettlementContourEditor);
    editorClose.addEventListener("click", closeSettlementContourEditor);
    centerToggle.addEventListener("click", toggleSettlementCenterEditMode);
    refreshSettlementContourEditorOptions();

    map.getContainer().addEventListener("pointerdown", handleSettlementPointerDown, true);
    map.getContainer().addEventListener("pointermove", handleSettlementPointerMove, true);
    map.getContainer().addEventListener("pointerup", handleSettlementPointerUp, true);
    map.getContainer().addEventListener("pointercancel", cancelSettlementDrawing, true);
  }

  function setSettlementToolStatus(message) {
    const status = document.getElementById("settlement-tool-status");
    if (status) status.textContent = message;
    const cancel = document.getElementById("settlement-draw-cancel");
    if (cancel) cancel.disabled = !window.settlementDrawingMode;
  }

  function beginSettlementDrawing(type) {
    if (!window.dndFirebase || !window.dndFirebase.isGameMaster) return;
    cancelSettlementDrawing();
    window.settlementDrawingMode = type;
    window.settlementDrawingActive = true;
    window.settlementDraft = [];
    map.dragging.disable();
    map.doubleClickZoom.disable();
    map.getContainer().style.touchAction = "none";
    setSettlementToolStatus(type === "city"
      ? "Зажми левую кнопку и обведи весь город. Отпусти, чтобы сохранить."
      : type === "village"
        ? "Зажми левую кнопку и обведи всю деревню. Отпусти, чтобы сохранить."
        : "Зажми левую кнопку и обведи участок труднопроходимой местности. Отпусти, чтобы сохранить.");
  }

  function handleSettlementPointerDown(event) {
    if (!window.settlementDrawingMode || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    window.settlementPointerDown = true;
    window.settlementDraft = [map.mouseEventToLatLng(event)];
    if (window.settlementDraftLine && map.hasLayer(window.settlementDraftLine)) map.removeLayer(window.settlementDraftLine);
    window.settlementDraftLine = L.polyline(window.settlementDraft, {
      color: "#f0d18a", weight: 3, opacity: 0.95,
      lineCap: "round", lineJoin: "round", interactive: false
    }).addTo(map);
    try { map.getContainer().setPointerCapture(event.pointerId); } catch (_) {}
  }

  function handleSettlementPointerMove(event) {
    if (!window.settlementDrawingMode || !window.settlementPointerDown) return;
    event.preventDefault();
    event.stopPropagation();
    const point = map.mouseEventToLatLng(event);
    const previous = window.settlementDraft[window.settlementDraft.length - 1];
    if (map.latLngToContainerPoint(previous).distanceTo(map.latLngToContainerPoint(point)) >= 4) {
      window.settlementDraft.push(point);
      window.settlementDraftLine.setLatLngs(window.settlementDraft);
    }
  }

  async function handleSettlementPointerUp(event) {
    if (!window.settlementDrawingMode || !window.settlementPointerDown) return;
    event.preventDefault();
    event.stopPropagation();
    const finalPoint = map.mouseEventToLatLng(event);
    const previous = window.settlementDraft[window.settlementDraft.length - 1];
    if (!previous || map.latLngToContainerPoint(previous).distanceTo(map.latLngToContainerPoint(finalPoint)) > 1) {
      window.settlementDraft.push(finalPoint);
    }
    window.settlementPointerDown = false;
    settlementJustDrew = true;
    setTimeout(function() { settlementJustDrew = false; }, 350);
    try { map.getContainer().releasePointerCapture(event.pointerId); } catch (_) {}

    if (window.settlementDraft.length < 8 || polygonArea(window.settlementDraft) < 100) {
      setSettlementToolStatus("Контур слишком маленький. Попробуй обвести поселение ещё раз.");
      if (window.settlementDraftLine && map.hasLayer(window.settlementDraftLine)) map.removeLayer(window.settlementDraftLine);
      window.settlementDraftLine = null;
      window.settlementDraft = [];
      return;
    }

    // Замыкаем область автоматически; после сохранения линия исчезнет.
    const type = window.settlementDrawingMode;
    const area = {
      id: (type === "terrain" ? "terrain_" : "settlement_") + Date.now() + "_" + Math.floor(Math.random() * 100000),
      type: type,
      points: type === "terrain"
        ? simplifySettlementEditorPoints(window.settlementDraft, 8)
        : window.settlementDraft.map(point => ({ lat: point.lat, lng: point.lng })),
      entrancePoints: [],
      exitPoints: [],
      createdAt: Date.now()
    };

    try {
      if (!window.dndFirebase) throw new Error("Firebase ещё не готов");
      if (type === "terrain") {
        if (typeof window.dndFirebase.saveTerrainArea !== "function") {
          throw new Error("Firebase ещё не готов к сохранению местности");
        }
        await window.dndFirebase.saveTerrainArea(area);
        setSettlementToolStatus("Зона труднопроходимой местности сохранена.");
      } else {
        if (typeof window.dndFirebase.saveSettlementAreas !== "function") {
          throw new Error("Firebase ещё не готов к сохранению поселений");
        }
        await window.dndFirebase.saveSettlementAreas(area);
        setSettlementToolStatus(type === "city"
          ? "Город сохранён. Его контур теперь невидим для всех игроков."
          : "Деревня сохранена. Её контур теперь невидим для всех игроков.");
      }
    } catch (error) {
      console.error("Не удалось сохранить область поселения:", error);
      setSettlementToolStatus("Ошибка сохранения: " + error.message);
      alert("Не удалось сохранить поселение в Firebase: " + error.message);
    }

    if (window.settlementDraftLine && map.hasLayer(window.settlementDraftLine)) map.removeLayer(window.settlementDraftLine);
    window.settlementDraftLine = null;
    window.settlementDraft = [];
    window.settlementDrawingMode = null;
    window.settlementDrawingActive = false;
    window.syncMapInteraction();
    map.doubleClickZoom.enable();
    map.getContainer().style.touchAction = "";
      setSettlementToolStatus(type === "city"
        ? "Город сохранён. Можно обвести следующий город, деревню или зону местности."
        : type === "village"
          ? "Деревня сохранена. Можно обвести следующую область."
          : "Зона местности сохранена. Можно обвести следующую область.");
  }

  function cancelSettlementDrawing() {
    window.settlementPointerDown = false;
    window.settlementDrawingMode = null;
    window.settlementDrawingActive = false;
    window.settlementDraft = [];
    if (window.settlementDraftLine && map.hasLayer(window.settlementDraftLine)) map.removeLayer(window.settlementDraftLine);
    window.settlementDraftLine = null;
    window.syncMapInteraction();
    if (map.doubleClickZoom) map.doubleClickZoom.enable();
    if (map.getContainer) map.getContainer().style.touchAction = "";
    setSettlementToolStatus("Обводка отменена. Выбери город или деревню.");
  }

  function initializeSettlementAreas() {
    // Храним флаг на window, чтобы он был доступен независимо от
    // области видимости, в которой оказался обработчик инициализации.
    if (window.settlementListenerStarted) return;
    window.settlementListenerStarted = true;
    const areasRef = ref(database, "settlements/areas");
    window.dndFirebase.saveSettlementAreas = async function(area) {
      if (!window.dndFirebase.ready || !window.dndFirebase.isGameMaster) {
        throw new Error("Создавать поселения может только ведущий");
      }
      await set(ref(database, "settlements/areas/" + area.id), area);
    };
    window.dndFirebase.saveSettlementCenter = async function(areaId, center) {
      if (!window.dndFirebase.ready || !window.dndFirebase.isGameMaster) {
        throw new Error("Устанавливать центры поселений может только ведущий");
      }
      if (!center || !Number.isFinite(Number(center.lat)) || !Number.isFinite(Number(center.lng))) {
        throw new Error("Некорректные координаты центра поселения");
      }
      await set(ref(database, "settlements/areas/" + areaId + "/center"), {
        lat: Number(Number(center.lat).toFixed(7)),
        lng: Number(Number(center.lng).toFixed(7))
      });
    };
    window.dndFirebase.saveSettlementBrushPoints = async function(areaId, brushPoints) {
      if (!window.dndFirebase.ready || !window.dndFirebase.isGameMaster) {
        throw new Error("Изменять контур кисти может только ведущий");
      }
      if (!Array.isArray(brushPoints) || brushPoints.length < 3) {
        throw new Error("Контур должен содержать не меньше трёх точек");
      }
      await set(ref(database, "settlements/areas/" + areaId + "/brushPoints"), brushPoints);
    };

    window.dndFirebase.saveTerrainArea = async function(area) {
      if (!window.dndFirebase.ready || !window.dndFirebase.isGameMaster) {
        throw new Error("Создавать зоны местности может только ведущий");
      }
      await set(ref(database, "terrain/areas/" + area.id), area);
    };
    window.dndFirebase.saveTerrainPoints = async function(areaId, points) {
      if (!window.dndFirebase.ready || !window.dndFirebase.isGameMaster) {
        throw new Error("Изменять зоны местности может только ведущий");
      }
      if (!Array.isArray(points) || points.length < 3) {
        throw new Error("Контур должен содержать не меньше трёх точек");
      }
      await set(ref(database, "terrain/areas/" + areaId + "/points"), points);
    };

    onValue(areasRef, function(snapshot) {
      const value = snapshot.val() || {};
      window.settlementAreas = Object.keys(value).map(key => ({
        ...value[key], id: value[key].id || key
      })).filter(area => Array.isArray(area.points) && area.points.length >= 3);
      window.settlementAreasLoaded = true;
      console.log("Области поселений загружены:", window.settlementAreas.length);
      if (typeof window.updateTerminalMarkerHideDistance === "function") {
        window.updateTerminalMarkerHideDistance();
      }
      if (window._restoreStaticSettlementOutlinesPending &&
          typeof window.restoreStaticSettlementOutlinesAfterReload === "function") {
        window.restoreStaticSettlementOutlinesAfterReload(window.partyPlaybackState);
      }
      refreshSettlementContourEditorOptions();
      if (Array.isArray(window.routeIntermediateCityIds) && window.routeIntermediateCityIds.length) {
        refreshRouteIntermediateCityOutlines();
      }
      if (window.updateRouteLine && Array.isArray(window.routePoints) && window.routePoints.length > 1) {
        window.updateRouteLine(null);
      }
      if (window.settlementContourEditorActive) {
        const updatedArea = getSelectedSettlementContourEditorArea();
        if (updatedArea && !settlementContourEditorPoints.length) {
          settlementContourEditorPoints = updatedArea.type === "terrain"
            ? (updatedArea.points || []).map(point => ({ lat: Number(point.lat), lng: Number(point.lng) }))
            : Array.isArray(updatedArea.brushPoints)
              ? updatedArea.brushPoints.map(point => ({ lat: Number(point.lat), lng: Number(point.lng) }))
              : simplifySettlementEditorPoints(updatedArea.points, 8);
          refreshSettlementContourEditor();
        }
      }
    }, function(error) {
      console.error("Ошибка загрузки областей поселений:", error);
    });

    const terrainRef = ref(database, "terrain/areas");
    onValue(terrainRef, function(snapshot) {
      const value = snapshot.val() || {};
      window.terrainAreas = Object.keys(value).map(key => {
        const area = { ...value[key], id: value[key].id || key };
        // Упрощаем и уже существующие зоны на стороне клиента, чтобы
        // расчёт пересечений маршрута не обходил сотни лишних вершин.
        if (area.type === "terrain" && Array.isArray(area.points) && area.points.length >= 3) {
          area.points = simplifySettlementEditorPoints(area.points, 8);
        }
        return area;
      }).filter(area => area.type === "terrain" && Array.isArray(area.points) && area.points.length >= 3);
      console.log("Зоны труднопроходимой местности загружены:", window.terrainAreas.length);
      if (typeof window.updateTerminalMarkerHideDistance === "function") {
        window.updateTerminalMarkerHideDistance();
      }
      refreshSettlementContourEditorOptions();
      if (window.updateRouteLine && Array.isArray(window.routePoints) && window.routePoints.length > 1) {
        window.updateRouteLine(null);
      }
      if (window.settlementContourEditorActive) {
        const updatedArea = getSelectedSettlementContourEditorArea();
        if (updatedArea && updatedArea.type === "terrain" && !settlementContourEditorPoints.length) {
          settlementContourEditorPoints = (updatedArea.points || []).map(point => ({
            lat: Number(point.lat), lng: Number(point.lng)
          }));
          refreshSettlementContourEditor();
        }
      }
    }, function(error) {
      console.error("Ошибка загрузки труднопроходимой местности:", error);
    });

    createSettlementToolbar();
  }

 // Тестовая проверка общей базы
  window.testFirebase = async function() {
    const testRef = ref(database, "connectionTest");

    try {
      await set(testRef, {
        message: "Связь работает!",
        updatedAt: Date.now()
      });

      const snapshot = await get(testRef);

      console.log("Проверка Firebase:", snapshot.val());
      alert("Успешно! Firebase записывает и читает данные.");
    } catch (error) {
      console.error("Ошибка Firebase:", error);
      alert("Ошибка Firebase: " + error.message);
    }
  };

  // Делаем Firebase доступным для следующих частей нашей системы.
  // Каждому UID соответствует собственный узел личных меток.
  window.dndFirebase = {
    app: app,
    auth: auth,
    database: database,
    uid: null,
    ready: false,
    isGameMaster: false,
    savePersonalMarkers: null,
    saveSettlementAreas: null,
    saveTerrainArea: null,
    saveTerrainPoints: null
  };

  // V62.7: isolated tactical room. Only its three authorized accounts.
  // Server rules are mandatory; an administrator explicitly enables the room
  // after verifying access. The old travel and player paths are untouched.
  const TACTICAL_PLAYER_UID = "GxDHXVutaKS30q4aNJ1KhROHueF3";
  const tacticalAllowed = () => {
    const current = auth.currentUser?.uid;
    return Boolean(current && (GAME_MASTER_UIDS.includes(current) || current === TACTICAL_PLAYER_UID));
  };
  window.dndTacticalSync = {
    watch(callback) {
      if (!tacticalAllowed()) throw new Error("Нет доступа к полю");
      let stopped = false, stopState = null;
      const emit = event => { if (!stopped && tacticalAllowed()) callback(event); };
      const stopConnection = onValue(ref(database, ".info/connected"), snapshot =>
        emit({type:"connection", connected:snapshot.val() === true}));
      const stopGate = onValue(ref(database, "tacticalDarknessV1/enabled"), snapshot => {
        if (stopState) { stopState(); stopState = null; }
        const enabled = snapshot.val() === true;
        emit({type:"gate", enabled});
        if (enabled && !stopped && tacticalAllowed()) {
          stopState = onValue(ref(database, "tacticalDarknessV1/state"),
            data => emit({type:"state", value:data.val()}),
            error => emit({type:"error", message:error.message}));
        }
      }, error => emit({type:"error", message:error.message}));
      return () => { stopped = true; stopGate(); stopConnection(); if (stopState) stopState(); };
    },
    async commit(expectedRevision, payload) {
      if (!tacticalAllowed() || !firebaseServerConnected) throw new Error("Нет подключения или доступа");
      const actor = auth.currentUser.uid;
      if (expectedRevision === 0 && !GAME_MASTER_UIDS.includes(actor)) throw new Error("Первое сохранение выполняет мастер");
      if (typeof payload !== "string" || payload.length > 200000) throw new Error("Слишком большой объём расстановки");
      const result = await runTransaction(ref(database, "tacticalDarknessV1/state"), current => {
        if (!tacticalAllowed() || auth.currentUser.uid !== actor) return undefined;
        const revision = current === null ? 0 : current.revision;
        if (revision !== expectedRevision) return undefined;
        return {revision:expectedRevision + 1, payload, updatedBy:actor};
      }, {applyLocally:false});
      return {committed:result.committed, value:result.snapshot.val()};
    }
  };

  async function initializePersonalMarkers(uid) {
    const personalMarkersRef = ref(database, "players/" + uid + "/markers");

    // Метод записи доступен только после подтверждённой авторизации.
    window.dndFirebase.savePersonalMarkers = async function(markers) {
      if (!window.dndFirebase.ready || window.dndFirebase.uid !== uid) {
        throw new Error("Firebase ещё не готов для сохранения личных меток");
      }

      const data = {};
      (Array.isArray(markers) ? markers : []).forEach(function(marker) {
        if (marker && marker.id !== undefined && marker.id !== null) {
          data[String(marker.id)] = marker;
        }
      });
      await set(personalMarkersRef, data);
    };

    // Переносим локальные метки этого браузера только если у UID
    // ещё нет личного набора в Firebase. Локальную копию не удаляем.
    const remoteSnapshot = await get(personalMarkersRef);
    if (!remoteSnapshot.exists()) {
      let localMarkers = [];
      try {
        localMarkers = JSON.parse(localStorage.getItem("markers") || "[]");
      } catch (error) {
        console.warn("Локальный список меток не удалось прочитать:", error);
      }

      if (Array.isArray(localMarkers) && localMarkers.length > 0) {
        const migrated = {};
        localMarkers.forEach(function(marker) {
          if (marker && marker.id !== undefined && marker.id !== null) {
            migrated[String(marker.id)] = marker;
          }
        });
        if (Object.keys(migrated).length > 0) {
          await set(personalMarkersRef, migrated);
          console.log("Личные метки перенесены в Firebase:", Object.keys(migrated).length);
        }
      }
    }

    // Слушаем только собственный узел. Чужие метки этому клиенту недоступны.
    onValue(personalMarkersRef, function(snapshot) {
      const value = snapshot.val() || {};
      const markers = Object.keys(value).map(function(key) {
        return value[key];
      });
      if (typeof window.applyPersonalMarkers === "function") {
        window.applyPersonalMarkers(markers);
      }
    }, function(error) {
      console.error("Ошибка чтения личных меток:", error);
    });
  }

  // Индикатор подключения на экране
  const status = document.createElement("div");

  status.style.cssText = `
    position: fixed;
    bottom: 12px;
    left: 12px;
    z-index: 2000;
    padding: 8px 12px;
    border-radius: 6px;
    background: #222;
    color: white;
    font: 13px sans-serif;
  `;

  status.textContent = "Вспоминаем карту";
  document.body.appendChild(status);

  // Анонимная авторизация игрока
  onAuthStateChanged(auth, function(user) {
    if (user) {
      window.dndFirebase.uid = user.uid;
      window.dndFirebase.ready = true;
      window.dndFirebase.isGameMaster = GAME_MASTER_UIDS.includes(user.uid);

      status.textContent = window.dndFirebase.isGameMaster
        ? "Firebase: ведущий авторизован"
        : "Путешествие не ждёт";
      status.style.background = "#245c32";

      const connectedStatusText = status.textContent;
      setTimeout(function() {
        if (status.textContent === connectedStatusText) {
          status.remove();
        }
      }, 1000);

      console.log("Firebase готов. UID:", user.uid);
      initializePersonalMarkers(user.uid).catch(function(error) {
        console.error("Ошибка загрузки личных меток:", error);
        if (!status.isConnected) document.body.appendChild(status);
        status.textContent = "Firebase: ошибка загрузки меток";
        status.style.background = "#8b2222";
      });
      initializeParty();
      initializeSettlementAreas();
    } else {
      window.dndFirebase.ready = false;
      window.dndFirebase.isGameMaster = false;
      if (!status.isConnected) document.body.appendChild(status);
      status.textContent = "Вспоминаем карту";

      signInAnonymously(auth).catch(function(error) {
        console.error("Ошибка авторизации Firebase:", error);
        if (!status.isConnected) document.body.appendChild(status);

        status.textContent = "Firebase: ошибка авторизации";
        status.style.background = "#8b2222";
      });
    }
  });
