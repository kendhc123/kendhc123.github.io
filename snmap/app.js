"use strict";

const $ = (id) => document.getElementById(id);
const districts = {
  "분당구": [37.378, 127.112, 13],
  "수정구": [37.454, 127.128, 13],
  "중원구": [37.431, 127.157, 13],
};
const center = [37.415, 127.128];
const map = L.map("map", {
  zoomControl: false, minZoom: 10, maxZoom: 19,
  maxBounds: [[-80, -180], [80, 180]], maxBoundsViscosity: 1,
}).setView(center, 13);
map.attributionControl.setPrefix(false);
const pins = L.layerGroup().addTo(map);
const position = L.layerGroup().addTo(map);
const popup = L.popup({ maxWidth: 310, minWidth: 210 });
const res = $("results");
const number = new Intl.NumberFormat("ko-KR");
const normalize = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const byName = new Intl.Collator("ko-KR").compare;
const icon = (name) => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const categoryNames = ["음식점", "카페·빵집", "식품·편의점", "병원·약국", "교육", "미용·건강", "쇼핑", "생활서비스", "스포츠·여가", "기타"];
const NURSING = 4;
const DEFAULT_LIST_ZOOM = 13;
const zoomKey = "snmap.listZoom";
let listZoom = DEFAULT_LIST_ZOOM;
let rooms = [];
let stores = [];
let storesById = new Map();
let filtered = [];
let index;
let mode = 0;
let pageSize = 45;
let selected = null;
let searchTimer;
let toastTimer;
let dataStatus = "loading";
let requestInitialFit = false;
let scopedList = false;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value != null) node.textContent = value;
  return node;
}

function showToast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4000);
}

function addBasemap() {
  const notice = $("basemap-status");
  const unavailable = () => {
    notice.textContent = "배경 지도를 불러오지 못했습니다. 가맹점 핀과 목록은 이용할 수 있어요.";
    notice.hidden = false;
  };
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe || !window.maplibregl || !window.MaplibreGLLeaflet) {
    unavailable();
    return;
  }
  probe.getExtension("WEBGL_lose_context")?.loseContext();

  maplibregl.setWorkerUrl(new URL("./vendor/maplibre-gl-worker.js", document.baseURI).href);
  const base = MaplibreGLLeaflet.maplibreGL({
    style: "https://tiles.openfreemap.org/styles/liberty",
    localIdeographFontFamily: '"Malgun Gothic", "Noto Sans CJK KR", sans-serif',
  }).addTo(map).getMaplibreMap();
  const timeout = setTimeout(unavailable, 8000);
  base.once("load", () => {
    clearTimeout(timeout);
    notice.hidden = true;
  });
  base.on("webglcontextlost", unavailable);
  base.on("webglcontextrestored", () => { notice.hidden = true; });
}

function tagLine(store) {
  const tags = element("span", "tags");
  if (store.mask === NURSING) {
    tags.append(element("span", "tag nursing", store.kind));
    if (store.access) tags.append(element("span", store.access === "직원 전용" ? "tag restricted" : "tag", store.access));
  }
  if (store.mask & 1) tags.append(element("span", "tag child", "아동수당"));
  if (store.mask & 2) tags.append(element("span", "tag gift", "성남사랑상품권"));
  if ((store.mask & 2) && store.method) tags.append(element("span", "tag", store.method.replaceAll("&", " · ")));
  if (store.lat == null) tags.append(element("span", "tag", "지도 위치 미확인"));
  return tags;
}

function externalLink(label, href) {
  const link = element("a", "", label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function storeDetail(store) {
  const detail = element("div", "popup");
  detail.append(element("h3", "", store.name), tagLine(store));
  if (store.address) detail.append(element("p", "", store.address));
  if (store.detail && store.detail !== store.name) detail.append(element("p", "", store.detail));
  if (store.type) detail.append(element("p", "", store.type));
  if (store.equipment) detail.append(element("p", "", "비치 물품 · " + store.equipment));
  if (store.mask === NURSING) detail.append(element("p", "", "방문 전 이용 가능 여부와 운영 시간을 확인해 주세요."));
  const actions = element("div", "actions");
  const query = [store.address || "성남", store.name].join(" ");
  actions.append(externalLink("네이버지도 검색", "https://map.naver.com/p/search/" + encodeURIComponent(query)));
  if (store.phone) {
    const call = element("a", "", store.phone);
    call.href = "tel:" + store.phone.replace(/[^\d+]/g, "");
    actions.append(call);
  }
  detail.append(actions);
  return detail;
}

function switchView(listView) {
  document.querySelector("main").classList.toggle("list-view", listView);
  $("view-toggle").innerHTML = icon(listView ? "map" : "list") + "<span>" + (listView ? "지도 보기" : mode === NURSING ? "수유실 목록" : "가맹점 목록") + "</span>";
  if (!listView) map.invalidateSize({ pan: false });
}

function openStore(store, move = false) {
  selected = store;
  if (store.lat == null) {
    const dialog = $("store-dialog") || element("dialog");
    dialog.id = "store-dialog";
    const form = element("form");
    form.method = "dialog";
    const close = element("button", "close plain");
    close.type = "submit";
    close.setAttribute("aria-label", "닫기");
    close.innerHTML = icon("x");
    form.append(close);
    dialog.replaceChildren(form, storeDetail(store));
    if (!dialog.isConnected) document.body.append(dialog);
    dialog.showModal();
  } else {
    if (move) {
      switchView(false);
      map.setView([store.lat, store.lon], Math.max(17, map.getZoom()), { animate: false });
    }
    popup.setLatLng([store.lat, store.lon]).setContent(storeDetail(store)).openOn(map);
  }
  for (const row of res.querySelectorAll(".store")) {
    row.setAttribute("aria-current", String(row.dataset.id === selected.id));
  }
}

function openBuilding(latlng, matches) {
  if (matches.length === 1) return openStore(matches[0]);
  const detail = element("div", "popup");
  detail.append(element("h3", "", "선택한 묶음 · " + number.format(matches.length) + "곳"));
  const list = element("div", "building-list");
  let offset = 0;
  function more() {
    const batch = matches.slice(offset, offset + 45);
    for (const store of batch) {
      const row = element("button", "", store.name);
      row.type = "button";
      row.append(element("small", "", [store.address, store.detail].filter(Boolean).join(" ")));
      row.addEventListener("click", () => openStore(store));
      list.append(row);
    }
    offset += batch.length;
    if (offset < matches.length) {
      const next = element("button", "", "더 보기");
      next.onclick = () => { next.remove(); more(); };
      list.append(next);
    }
  }
  more();
  L.DomEvent.disableScrollPropagation(list);
  detail.append(list);
  popup.setLatLng(latlng).setContent(detail).openOn(map);
}

function mapPoint(store) {
  return { type: "Feature", geometry: { type: "Point", coordinates: [store.lon, store.lat] },
    properties: { id: store.id, count: 1, child: Number(store.mask === 1), gift: Number(store.mask === 2), both: Number(store.mask === 3) } };
}

function getLeaves(clusterId) {
  return index.getLeaves(clusterId, Infinity).map((point) => storesById.get(point.properties.id));
}

function renderMap() {
  if (!index) return;
  pins.clearLayers();
  const bounds = map.getBounds().pad(0.1);
  const zoom = map.getZoom();
  const viewport = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
  const points = index.getClusters(viewport, zoom);
  const singleLocations = new Map();
  for (const point of points) {
    const [lon, lat] = point.geometry.coordinates;
    if (!point.properties.cluster) {
      const key = lat + "," + lon;
      if (!singleLocations.has(key)) singleLocations.set(key, []);
      singleLocations.get(key).push(storesById.get(point.properties.id));
      continue;
    }
    const { cluster_id: id, count, child, gift, both } = point.properties;
    drawMarker([lat, lon], count, mode === NURSING ? "nursing" : child === count ? "child" : gift === count ? "gift" : both === count ? "both" : "mixed", () => {
      const next = index.getClusterExpansionZoom(id);
      if (map.getZoom() >= listZoom || next > map.getMaxZoom()) openBuilding([lat, lon], getLeaves(id));
      else map.setView([lat, lon], Math.min(next, listZoom));
    });
  }
  for (const matches of singleLocations.values()) {
    const { lat, lon, mask } = matches[0];
    const homogeneous = matches.every((store) => store.mask === mask);
    const style = homogeneous ? ["", "child", "gift", "both", "nursing"][mask] : "mixed";
    drawMarker([lat, lon], matches.length, style, () => openBuilding([lat, lon], matches), matches[0].name);
  }
}

function drawMarker(latlng, count, style, click, name) {
  const size = count === 1 ? 15 : count > 999 ? 40 : count > 99 ? 36 : 29;
  const label = count > 1 ? number.format(count) + (mode === NURSING ? "개 수유실" : "개 가맹점") : name;
  L.marker(latlng, {
    title: label, alt: label,
    icon: L.divIcon({ className: "map-point " + style, html: count === 1 ? "" : String(count), iconSize: [size, size] }),
  }).on("add", (event) => {
    event.target.getElement().setAttribute("aria-label", label);
  }).on("click", click).addTo(pins);
}

function makeRow(store) {
  const row = element("button", "store");
  row.type = "button";
  row.dataset.id = store.id;
  row.setAttribute("aria-current", String(store === selected));
  const symbol = element("span", "store-icon " + ["", "child", "gift", "both", "nursing"][store.mask]);
  symbol.innerHTML = icon(store.mask === NURSING ? "pin" : "store");
  const body = element("span");
  body.append(element("span", "store-name", store.name));
  const description = [store.type, store.address, store.mask === NURSING ? store.detail : ""].filter(Boolean).join(" · ");
  if (description) body.append(element("span", "store-address", description));
  body.append(tagLine(store));
  row.append(symbol, body);
  row.addEventListener("click", () => openStore(store, true));
  return row;
}

function renderList(reset = false) {
  if (dataStatus === "loading") return;
  if (dataStatus === "error") {
    $("count").textContent = "";
    const retry = element("button", "more", "데이터 다시 불러오기");
    retry.type = "button";
    retry.onclick = load;
    res.replaceChildren(element("p", "empty", "가맹점 데이터를 불러오지 못했습니다."), retry);
    return;
  }
  const bounds = map.getBounds();
  const origin = map.getCenter();
  const visible = scopedList ? filtered : filtered.filter((store) => store.lat != null && bounds.contains([store.lat, store.lon]));
  if (!scopedList) {
    const distance = (store) => (store.lat - origin.lat) ** 2 + ((store.lon - origin.lng) * 0.793) ** 2;
    visible.sort((a, b) => distance(a) - distance(b) || byName(a.name, b.name));
  }
  $("result-title").textContent = mode === NURSING ? "수유실" : scopedList ? "검색 결과" : "이 지도 주변";
  $("count").textContent = number.format(visible.length) + "곳";
  const previous = reset ? 0 : res.scrollTop;
  const rows = visible.slice(0, pageSize).map(makeRow);
  if (visible.length > pageSize) {
    const more = element("button", "more", "가맹점 더 보기");
    more.type = "button";
    more.addEventListener("click", () => { pageSize += 45; renderList(); });
    rows.push(more);
  }
  if (!rows.length) rows.push(element("p", "empty", scopedList
    ? "해당 조건의 장소가 없습니다. 검색어나 필터를 바꿔 보세요."
    : "현재 화면에 표시할 가맹점이 없습니다. 지도를 이동하거나 검색해 보세요."));
  res.replaceChildren(...rows);
  res.scrollTop = previous;
}

function applyFilters({ fit = false } = {}) {
  if (dataStatus !== "loaded") return;
  pageSize = 45;
  selected = null;
  map.closePopup();
  const terms = $("search").value.trim().split(/\s+/).map(normalize).filter(Boolean);
  const phrase = terms.join("");
  const district = $("district").value;
  const category = $("category").value;
  const method = $("method").value;
  scopedList = Boolean(terms.length || district || category || method || mode);
  filtered = (mode === NURSING ? rooms : stores).filter((store) => (!mode || (store.mask & mode) === mode)
    && (!district || store.district === district)
    && (!category || store.category === category)
    && (!method || (store.mask & 2) && store.method.includes(method))
    && terms.every((term) => store.search.includes(term)));
  if (scopedList) {
    const rank = (store) => !phrase ? 0 : store.normalName === phrase ? 0 : store.normalName.startsWith(phrase) ? 1 : store.normalName.includes(phrase) ? 2 : 3;
    filtered.sort((a, b) => rank(a) - rank(b) || Number(b.lat != null) - Number(a.lat != null) || byName(a.name, b.name));
  }
  const points = filtered.filter((store) => store.lat != null).map(mapPoint);
  index = new Supercluster({
    radius: 51, maxZoom: 16,
    map: ({ count, child, gift, both }) => ({ count, child, gift, both }),
    reduce: (acc, item) => {
      acc.count += item.count;
      acc.child += item.child;
      acc.gift += item.gift;
      acc.both += item.both;
    },
  }).load(points);
  if (mode === NURSING && !rooms.length) {
    $("map-status").textContent = $("room-date").textContent;
  } else $("map-status").textContent = (district || "성남시") + " · 지도 " + number.format(points.length) + "곳";
  if (fit && phrase && points.length) {
    const bounds = L.latLngBounds(points.map(({ geometry }) => geometry.coordinates.slice().reverse()));
    map.fitBounds(bounds, { padding: [45, 45], maxZoom: 17 });
  }
  renderMap();
  renderList(true);
}

function reportCoverage(data) {
  const { totals, mapped, coordinateSources } = data;
  $("coverage").textContent = "아동수당 " + number.format(mapped[0]) + " / " + number.format(totals[0])
    + "곳, 상품권 " + number.format(mapped[1]) + " / " + number.format(totals[1])
    + "곳의 주소를 지도에 표시합니다. 위치 미확인 가맹점도 이름과 주소로 검색할 수 있습니다.";
  const target = $("coordinates-source");
  target.append("좌표 자료 ");
  coordinateSources.forEach(({ name, url }, i) => {
    if (i) target.append(" · ");
    target.append(externalLink(name, url));
  });
}

async function load() {
  try {
    dataStatus = "loading";
    const response = await fetch("./merchants.json");
    if (!response.ok) throw new Error("Data request failed");
    const data = await response.json();
    if (data.schemaVersion != null && (data.schemaVersion !== 1 || data.merchantIds?.length !== data.rows.length)) {
      throw new Error("Unsupported merchant data");
    }
    stores = data.rows.map(([name, type, category, district, address, detail, phone, method, mask, lat, lon, aliases = "", alternateAddresses = ""], i) => ({
      id: data.merchantIds?.[i] ?? String(i), name, type, category, district, address, detail, phone, method, mask, lat, lon,
      normalName: normalize(name),
      search: normalize([name, aliases, type, category, district, address, detail, alternateAddresses].join(" ")),
    }));
    storesById = new Map(stores.map(store => [store.id, store]));
    if (storesById.size !== stores.length) throw new Error("Duplicate merchant IDs");
    for (const room of rooms) storesById.set(room.id, room);
    if (data.dataVersion) document.documentElement.dataset.catalogVersion = data.dataVersion;
    for (const date of document.querySelectorAll("[data-source-date]")) {
      const value = data.sourceDates?.[date.dataset.sourceDate];
      if (value) date.textContent = value.replaceAll("-", ".");
    }
    for (const category of categoryNames) $("category").append(element("option", "", category));
    reportCoverage(data);
    dataStatus = "loaded";
    applyFilters({ fit: requestInitialFit });
  } catch (error) {
    console.error(error);
    dataStatus = "error";
    renderList();
    showToast("가맹점 데이터를 불러오지 못했습니다.");
  }
}

map.on("moveend", () => {
  renderMap();
  if (!scopedList) { pageSize = 45; renderList(true); }
});
function setListZoom(value, persist = true) {
  listZoom = Number.isInteger(value) && value >= 10 && value <= 17 ? value : DEFAULT_LIST_ZOOM;
  $("list-zoom").value = listZoom;
  const label = listZoom === 10 ? "바로 목록 열기" : "레벨 " + listZoom + (listZoom === DEFAULT_LIST_ZOOM ? " · 기본값" : " 이상");
  $("zoom-value").value = label;
  $("list-zoom").setAttribute("aria-valuetext", label);
  if (persist) {
    try { localStorage.setItem(zoomKey, String(listZoom)); } catch { /* session only */ }
  }
}
let savedZoom;
try { savedZoom = Number(localStorage.getItem(zoomKey)); } catch { /* storage disabled */ }
setListZoom(savedZoom, false);
$("list-zoom").oninput = event => setListZoom(event.target.valueAsNumber);
$("reset-zoom").onclick = () => setListZoom(DEFAULT_LIST_ZOOM);
// A separate history entry keeps the map, filters and the current list scroll intact.
function showRoute() {
  const settings = location.hash === "#settings";
  const page = $("settings-page");
  const wasOpen = !page.hidden;
  page.hidden = !settings;
  document.querySelector("main").inert = settings;
  document.querySelector(".topbar").inert = settings;
  document.title = settings ? "설정 | 성남 사용처 지도" : "성남 사용처 지도";
  if (settings && !wasOpen) {
    page.scrollTop = 0;
    $("settings-back").focus();
  } else if (!settings && wasOpen) {
    $("settings-button").focus();
  }
}
$("settings-button").onclick = () => {
  history.pushState({ fromMap: true }, "", "#settings");
  showRoute();
};
$("settings-back").onclick = () => {
  if (history.state?.fromMap) return history.back();
  history.replaceState(null, "", location.pathname + location.search);
  showRoute();
};
window.addEventListener("hashchange", showRoute);
window.addEventListener("popstate", showRoute);
showRoute();
$("zoom-in").onclick = () => map.zoomIn();
$("zoom-out").onclick = () => map.zoomOut();
function updateZoomButtons() {
  $("zoom-in").disabled = map.getZoom() >= map.getMaxZoom();
  $("zoom-out").disabled = map.getZoom() <= map.getMinZoom();
}
map.on("zoomend", updateZoomButtons);
updateZoomButtons();
$("view-toggle").onclick = () => switchView(!document.querySelector("main").classList.contains("list-view"));
$("locate").onclick = () => {
  if (!navigator.geolocation) return showToast("이 환경에서는 현재 위치를 사용할 수 없습니다.");
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    const point = [coords.latitude, coords.longitude];
    position.clearLayers();
    L.circleMarker(point, { radius: 8, color: "white", weight: 2, fillColor: "#1765db", fillOpacity: 1 })
      .bindTooltip("내 위치").addTo(position);
    map.setView(point, 16);
  }, () => showToast("현재 위치를 찾을 수 없습니다. 브라우저 위치 권한을 확인해 주세요."), { timeout: 8000 });
};
for (const button of document.querySelectorAll("[data-mode]")) {
  button.onclick = () => {
    const bit = Number(button.dataset.mode);
    if (bit === 0) mode = 0;
    else if (bit === NURSING) mode = mode === NURSING ? 0 : NURSING;
    else mode = (mode & 3) ^ bit;
    for (const item of document.querySelectorAll("[data-mode]")) {
      const filter = Number(item.dataset.mode);
      item.setAttribute("aria-pressed", String(filter === 0 ? mode === 0 : Boolean(mode & filter)));
    }
    const nursing = mode === NURSING;
    $("category").parentElement.hidden = nursing;
    if (nursing) $("category").value = "";
    $("search").placeholder = nursing ? "시설명, 주소 또는 비치 물품 검색" : "가게 이름, 업종 또는 주소 검색";
    $("search").setAttribute("aria-label", $("search").placeholder);
    document.querySelector(".legend").hidden = nursing;
    $("room-legend").hidden = !nursing;
    switchView(document.querySelector("main").classList.contains("list-view"));
    $("method-control").hidden = !(mode & 2);
    if (!(mode & 2)) $("method").value = "";
    applyFilters();
  };
}
$("district").onchange = () => {
  const region = districts[$("district").value];
  applyFilters();
  if (region) map.setView(region.slice(0, 2), region[2]);
  else map.setView(center, 13);
};
$("category").onchange = $("method").onchange = () => applyFilters();
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => applyFilters(), 120);
});
$("search").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  clearTimeout(searchTimer);
  requestInitialFit = true;
  applyFilters({ fit: true });
  if ($("search").value.trim() && matchMedia("(max-width: 700px)").matches) switchView(true);
});
async function loadRooms() {
  try {
    const response = await fetch("./nursing.json");
    if (!response.ok) throw new Error("Nursing rooms unavailable");
    const data = await response.json();
    rooms = data.rooms.map(room => ({
      ...room, mask: NURSING, normalName: normalize(room.name),
      search: normalize([room.name, room.kind, "수유실", room.address, room.detail, room.lot, room.access, room.equipment].join(" ")),
    }));
    for (const room of rooms) storesById.set(room.id, room);
    $("room-date").textContent = data.date.replaceAll("-", ".");
  } catch (error) {
    console.error(error);
    $("room-date").textContent = "수유실 정보를 불러오지 못했습니다.";
  }
  if (mode === NURSING) applyFilters({ fit: requestInitialFit });
}

async function loadBoundary() {
  try {
    const response = await fetch("./seongnam.geojson");
    if (!response.ok) throw new Error("Boundary unavailable");
    const boundary = await response.json();
    for (const style of [{ color: "white", weight: 5.5 }, { color: "#c14c20", weight: 3, dashArray: "9 5" }]) {
      L.geoJSON(boundary, { interactive: false, style }).addTo(map);
    }
  } catch (error) {
    console.error(error);
    showToast("성남시 경계를 불러오지 못했습니다.");
  }
}

load();
loadRooms();
loadBoundary();
addBasemap();
