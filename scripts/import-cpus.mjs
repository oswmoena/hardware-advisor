// Convierte las tablas de Wikipedia (data/raw/, generadas por fetch-wikipedia.mjs)
// en fichas de CPU sin puntuar y las agrega a data/cpus/<marca>.json.
//
// - Las fichas que ya existen (mismo id) NO se modifican: los datos curados a mano mandan.
// - Las nuevas entran con scores en null y score_meta.method = "pending".
//
// Uso:  npm run import:cpus             (escribe los archivos)
//       npm run import:cpus -- --dry    (solo muestra qué haría)
//       npm run import:cpus -- --verbose (lista las filas omitidas y el motivo)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatJson } from "./lib/json-format.mjs";
import { allNums, num, parseRelease, slug } from "./lib/parse.mjs";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const dry = process.argv.includes("--dry");
const verbose = process.argv.includes("--verbose");

// --- Qué tablas se importan --------------------------------------------------
// Cada regla: página (archivo en data/raw), regex de la sección, y datos que la
// tabla no trae. `release` es el año por defecto si la fila no tiene fecha.
// `occurrence` (1, 2…) elige una sola de las tablas cuando la página repite el nombre
// de sección; `tdp` fija la potencia base cuando la tabla solo trae cTDP.
const INTEL = [
  // 2015-2018: 5.ª a 8.ª gen. Broadwell solo en laptops: su escritorio (LGA1150) usa DDR3.
  { file: "broadwell-microarchitecture", section: /^Mobile processors$/, platform: "mobile", arch: "Broadwell", release: "2015" },
  { file: "skylake-microarchitecture", section: /^Mainstream desktop processors$/, platform: "desktop", socket: "LGA1151", arch: "Skylake", release: "2015" },
  { file: "skylake-microarchitecture", section: /^Mobile processors$/, platform: "mobile", arch: "Skylake", release: "2015" },
  { file: "kaby-lake", section: /^Desktop processors$/, platform: "desktop", socket: "LGA1151", arch: "Kaby Lake", release: "2017" },
  { file: "kaby-lake", section: /^High power$/, occurrence: 1, platform: "mobile", arch: "Kaby Lake", release: "2017" },
  { file: "kaby-lake", section: /^Low\/medium power$/, occurrence: 1, platform: "mobile", arch: "Kaby Lake", release: "2016" },
  { file: "kaby-lake", section: /^Low\/medium power$/, occurrence: 2, platform: "mobile", arch: "Kaby Lake Refresh", release: "2017" },
  { file: "kaby-lake", section: /^High power$/, occurrence: 2, platform: "mobile", arch: "Kaby Lake-G", release: "2018" },
  { file: "kaby-lake", section: /^Low power$/, platform: "mobile", arch: "Amber Lake", release: "2018" },
  { file: "kaby-lake", section: /^Mobile processors$/, platform: "mobile", arch: "Amber Lake", release: "2019" },
  { file: "coffee-lake", section: /^Coffee Lake-S \(Desktop processors\)$/, platform: "desktop", socket: "LGA1151", arch: "Coffee Lake", release: "2017" },
  { file: "coffee-lake", section: /^Mobile processors \(Coffee Lake H and Coffee Lake U\)$/, platform: "mobile", arch: "Coffee Lake", release: "2018" },
  { file: "whiskey-lake", section: /^Mobile processors$/, platform: "mobile", arch: "Whiskey Lake", release: "2018", tdp: 15 },
  // 2019-2020: 9.ª y 10.ª gen (núcleos Skylake mejorados) e Ice Lake
  { file: "coffee-lake", section: /^Coffee Lake-S \(desktop processors\)$/, platform: "desktop", socket: "LGA1151", arch: "Coffee Lake Refresh", release: "2019" },
  { file: "coffee-lake", section: /Coffee Lake-H Refresh/, platform: "mobile", arch: "Coffee Lake Refresh", release: "2019" },
  { file: "comet-lake", section: /^Comet Lake-S$/, platform: "desktop", socket: "LGA1200", arch: "Comet Lake", release: "2020" },
  { file: "comet-lake", section: /^Desktop processors$/, platform: "desktop", socket: "LGA1200", arch: "Comet Lake Refresh", release: "2021" },
  { file: "comet-lake", section: /^Comet Lake-(H|U)/, platform: "mobile", arch: "Comet Lake", release: "2020" },
  { file: "ice-lake-microprocessor", section: /^Ice Lake \(mobile\)$/, platform: "mobile", arch: "Ice Lake", release: "2019" },
  { file: "tiger-lake", section: /^Mobile processors \(Tiger Lake-H\)$/, platform: "mobile", arch: "Tiger Lake", release: "2021" },
  { file: "tiger-lake", section: /Tiger Lake-H35/, platform: "mobile", arch: "Tiger Lake", release: "2021" },
  { file: "tiger-lake", section: /^Mobile processors \(UP3-class\)$/, platform: "mobile", arch: "Tiger Lake", release: "2020" },
  { file: "tiger-lake", section: /^Mobile processors \(UP4-class\)$/, platform: "mobile", arch: "Tiger Lake", release: "2020" },
  { file: "rocket-lake", section: /^Rocket Lake-S/, platform: "desktop", socket: "LGA1200", arch: "Rocket Lake", release: "2021" },
  { file: "alder-lake", section: /Alder Lake-S\)$/, platform: "desktop", socket: "LGA1700", arch: "Alder Lake", release: "2022" },
  { file: "alder-lake", section: /^Alder Lake-(HX|H|P|U)$/, platform: "mobile", arch: "Alder Lake", release: "2022" },
  { file: "alder-lake", section: /^Alder Lake-N$/, platform: "mobile", arch: "Alder Lake-N (Gracemont)", release: "2023" },
  { file: "alder-lake", section: /^Twin Lake-N$/, platform: "mobile", arch: "Twin Lake (Gracemont)", release: "2025" },
  { file: "raptor-lake", section: /^Raptor Lake-S$/, platform: "desktop", socket: "LGA1700", arch: "Raptor Lake", release: "2022" },
  { file: "raptor-lake", section: /^Raptor Lake-S Refresh$/, platform: "desktop", socket: "LGA1700", arch: "Raptor Lake Refresh", release: "2023" },
  { file: "raptor-lake", section: /^Raptor Lake-(HX|H|PX|P|U)$/, platform: "mobile", arch: "Raptor Lake", release: "2023" },
  { file: "raptor-lake", section: /^Raptor Lake-(HX|U) Refresh$/, platform: "mobile", arch: "Raptor Lake Refresh", release: "2024" },
  { file: "raptor-lake", section: /^Raptor Lake-(H|U) Re-refresh$/, platform: "mobile", arch: "Raptor Lake Refresh", release: "2025" },
  { file: "meteor-lake", section: /^Meteor Lake-(H|U)$/, platform: "mobile", arch: "Meteor Lake", release: "2023" },
  { file: "arrow-lake-microprocessor", section: /^Arrow Lake-S$/, platform: "desktop", socket: "LGA1851", arch: "Arrow Lake", release: "2024" },
  { file: "arrow-lake-microprocessor", section: /^Arrow Lake-(HX|H|U)$/, platform: "mobile", arch: "Arrow Lake", release: "2025" },
  { file: "lunar-lake", section: /^Mobile processors$/, platform: "mobile", arch: "Lunar Lake", release: "2024" },
];

const RYZEN = "list-of-amd-ryzen-processors";
const AMD = [
  // 2017-2018: Ryzen 1000 y 2000 (Zen y Zen+), y Dalí (Zen, 2020)
  { section: /^Summit Ridge \(1000 series/, platform: "desktop", socket: "AM4", release: "2017" },
  { section: /^Raven Ridge \(2000 series with Radeon/, platform: "desktop", socket: "AM4", release: "2018" },
  { section: /^Pinnacle Ridge \(2000 series/, platform: "desktop", socket: "AM4", release: "2018" },
  { section: /^Raven Ridge \(Zen/, platform: "mobile", release: "2018" },
  { section: /^Dalí/, platform: "mobile", release: "2020" },
  // 2019-2020: Ryzen 3000 (Zen 2 y APUs Zen+) y Ryzen 4000 (Renoir)
  { section: /^Matisse \(3000 series/, platform: "desktop", socket: "AM4", release: "2019" },
  { section: /^Picasso \(3000 series with Radeon/, platform: "desktop", socket: "AM4", release: "2019" },
  { section: /^Renoir \(4000 series/, platform: "desktop", socket: "AM4", release: "2020" },
  { section: /^Picasso \(Zen\+/, platform: "mobile", release: "2019" },
  { section: /^Renoir \(Zen 2/, platform: "mobile", release: "2020" },
  { section: /^Vermeer \(5000 series/, platform: "desktop", socket: "AM4" },
  { section: /^Cezanne \(5000 series/, platform: "desktop", socket: "AM4", release: "2021" },
  { section: /^Raphael \(7000 series/, platform: "desktop", socket: "AM5" },
  { section: /^Phoenix \(8000 series/, platform: "desktop", socket: "AM5" },
  { section: /^Granite Ridge \(9000 series/, platform: "desktop", socket: "AM5" },
  { section: /^Gorgon Point AM5/, platform: "desktop", socket: "AM5" },
  { section: /^Lucienne/, platform: "mobile", release: "2021" },
  { section: /^Cezanne and Barceló/, platform: "mobile" },
  { section: /^Rembrandt/, platform: "mobile" },
  { section: /^Mendocino/, platform: "mobile" },
  { section: /^Barcelo-R/, platform: "mobile" },
  { section: /^Phoenix \(7040 series/, platform: "mobile" },
  { section: /^Dragon Range/, platform: "mobile" },
  { section: /^Hawk Point/, platform: "mobile", release: "2024" },
  { section: /^Fire Range/, platform: "mobile" },
  { section: /^Strix (Point|Halo)/, platform: "mobile" },
  { section: /^Gorgon (Point|Halo) \(/, platform: "mobile" },
].map((rule) => ({ ...rule, file: RYZEN }));

// APUs AMD anteriores a Ryzen (serie A, Athlon, E): otra página y otro formato de tabla.
// En escritorio solo AM4, que usa DDR4; las FM2+ (DDR3) quedan fuera.
const APU = "list-of-amd-accelerated-processing-units";
const AMD_APU = [
  { section: /^"Carrizo" \(2016\)$/, platform: "desktop", arch: "Excavator (Carrizo)", release: "2016" },
  { section: /^"Bristol Ridge" \(2016\)$/, occurrence: 1, platform: "desktop", socket: "AM4", arch: "Excavator (Bristol Ridge)", release: "2016" },
  { section: /^"Carrizo" \(2015\)$/, platform: "mobile", arch: "Excavator (Carrizo)", release: "2015" },
  { section: /^"Bristol Ridge" \(2016\)$/, occurrence: 2, platform: "mobile", arch: "Excavator (Bristol Ridge)", release: "2016" },
  { section: /^"Stoney Ridge" \(2016\)$/, platform: "mobile", arch: "Excavator (Stoney Ridge)", release: "2016" },
  { section: /^"Carrizo-L" \(2015\)$/, platform: "mobile", arch: "Puma+ (Carrizo-L)", release: "2015" },
].map((rule) => ({ ...rule, file: APU, apu: true }));

// --- Utilidades de parseo ---------------------------------------------------
const coresOf = (s) => {
  const m = String(s ?? "").match(/(\d+)\s*(?:\((\d+)\))?/);
  return m ? { cores: Number(m[1]), threads: Number(m[2] ?? m[1]) } : null;
};

// Busca columnas por patrón. `isE` excluye columnas de núcleos de eficiencia/compactos.
const isECol = (h) => /\/ (E|LP-E)( |$)|Zen ?\dc|\(Zen ?\dc\)/.test(h);
const isGpuCol = (h) => /GPU|Graphics|Xe|CU/.test(h);
const cols = (headers, test) => headers.map((h, i) => [h, i]).filter(([h]) => test(h)).map(([, i]) => i);

function rowToCpu(headers, row, rule, brand, source) {
  const get = (i) => (i === undefined ? undefined : row[i]);
  const first = (test) => get(cols(headers, test)[0]);

  // Nombre
  const clean = (s) => String(s ?? "").replace(/\[[^\]]*\]/g, "").replace(/\(PRO\)\s*/gi, "").replace(/\s+/g, " ").trim();
  const branding = clean(first((h) => /branding/i.test(h) && !/\(2\)/.test(h)));
  // "1235U (with IPU)": algunos modelos solo aparecen con este sufijo; si el modelo base
  // también está, ambos generan el mismo id y se deduplican.
  const model = clean(first((h) => /^(Model|SKU)( |$)|branding and model \(2\)/i.test(h))).replace(/\s*\(with IPU\)/i, "");
  if (!branding || !model || /^(—|-|n\/a)/i.test(model)) return { skip: "sin nombre" };
  if (/^Xeon/i.test(branding)) return { skip: "servidor / estación de trabajo" };
  // Escritorio soldado a la placa (Skylake-R "BGA 1440", para equipos todo en uno).
  if (rule.platform === "desktop" && /^BGA/i.test(clean(first((h) => /^Socket/i.test(h))))) return { skip: "soldada (BGA)" };
  const name = /^Core [im]\d$/.test(branding) ? `${branding}-${model}` : `${branding} ${model}`;

  // Núcleos
  const totalCol = cols(headers, (h) => /cores/i.test(h) && /total/i.test(h))[0];
  const pCol = cols(headers, (h) => /cores/i.test(h) && (/\/ P( |$)/.test(h) || /\/ Zen ?\d\+?( |$)|\/ Zen 2\/3\+\/4\/5/.test(h)))[0];
  const eCols = cols(headers, (h) => /cores/i.test(h) && isECol(h));
  const singleCol = cols(headers, (h) => /cores/i.test(h) && !isGpuCol(h))[0];
  let performance, efficiency = 0, threads = 0;
  if (pCol !== undefined) {
    const p = coresOf(get(pCol));
    if (!p) return { skip: "núcleos ilegibles" };
    performance = p.cores;
    threads = p.threads;
    for (const c of eCols) {
      const e = coresOf(get(c));
      if (e) { efficiency += e.cores; threads += e.threads; }
    }
    const total = coresOf(get(totalCol));
    if (total) threads = total.threads; // la columna total es la más confiable
  } else {
    const c = coresOf(get(totalCol ?? singleCol));
    if (!c) return { skip: "núcleos ilegibles" };
    performance = c.cores;
    threads = c.threads;
  }

  // Relojes: base = máximo entre columnas "base" de núcleos P; boost = máximo entre turbo/boost.
  const clockVals = (test) => cols(headers, (h) => test(h) && !isECol(h) && !isGpuCol(h) && !/all.?core|active cores \/ [2-9]|\/ All( |$)/i.test(h))
    .map((i) => num(row[i])).filter((v) => v && v < 10);
  const isBoostCol = (h) => /turbo|boost|PBO|PB2|XFR/i.test(h);
  const base =
    Math.max(...clockVals((h) => /base/i.test(h) && /clock|freq|GHz/i.test(h) && !/^Power/i.test(h)), 0) ||
    // Tablas antiguas: la base es simplemente "CPU clock rate (GHz)".
    Math.max(...clockVals((h) => /clock rate|frequency/i.test(h) && !isBoostCol(h) && !/max/i.test(h)), 0) ||
    undefined;
  // Ryzen 1000/2000 llaman al boost "PBO", "PB2" o "XFR".
  const boost = Math.max(...clockVals((h) => /turbo|boost|max turbo|PBO|PB2|XFR/i.test(h)), 0) || undefined;

  // Potencia ("Base freq at TDP / @35 W" es un reloj, no una potencia)
  const tdpCols = cols(headers, (h) => (/TDP|PL1|PL2|^Power \//i.test(h)) && !/freq|clock/i.test(h));
  const notBase = (h) => /turbo|PL2|down|^TDP \/ cTDP/i.test(h);
  const baseTdpCol =
    tdpCols.find((i) => !notBase(headers[i]) && /base|PL1|^TDP( \(cTDP\))?$/i.test(headers[i])) ??
    tdpCols.find((i) => !notBase(headers[i]));
  const baseW = rule.tdp ?? num(get(baseTdpCol));
  // "600 MHz / 10 W" (cTDP down de Broadwell): la frecuencia no es una potencia.
  const maxW = Math.max(...tdpCols.flatMap((i) => allNums(String(row[i] ?? "").replace(/[\d.]+\s*[MG]Hz/gi, ""))), 0) || undefined;

  // Lanzamiento y NPU
  const release = parseRelease(first((h) => /release|launch/i.test(h) && !/price/i.test(h))) ?? rule.release;
  if (!release) return { skip: "sin fecha de lanzamiento" };
  const npu = num(first((h) => /NPU/i.test(h)));

  const brandKey = brand.toLowerCase();
  const nameSlug = slug(name).replace(new RegExp(`^${brandKey}-`), ""); // "Intel Processor N100" → "processor-n100"
  const aliases = new Set();
  const intelProc = name.match(/^Intel Processor (.+)$/);
  if (intelProc) [intelProc[1], `Processor ${intelProc[1]}`].forEach((a) => aliases.add(a));
  const iCore = name.match(/^Core ([im]\d)-(.+)$/);
  if (iCore) ["{i}-{m}", "{i} {m}", "Core {i} {m}"].forEach((p) => aliases.add(p.replace("{i}", iCore[1]).replace("{m}", iCore[2])));
  const ryzen = name.match(/^Ryzen (\d) (.+)$/);
  if (ryzen) aliases.add(`R${ryzen[1]} ${ryzen[2]}`);
  if (/^Core Ultra /.test(name)) aliases.add(name.replace(/^Core /, ""));

  const cpu = {
    id: `${brandKey}-${nameSlug}`,
    brand,
    name,
    aliases: [...aliases].filter((a) => a !== name),
    platform: rule.platform,
    isa: "x86",
    release,
    architecture: rule.arch ?? amdArch(rule.sectionText),
    cores: { performance, efficiency, threads: Math.max(threads, performance + efficiency) },
  };
  if (base || boost) cpu.clocks_ghz = { ...(base && { base }), ...(boost && { boost }) };
  if (baseW) cpu.power_w = { base: baseW, ...(maxW && maxW > baseW && { max: maxW }) };
  cpu.socket = rule.platform === "desktop" ? rule.socket : null;
  if (npu) cpu.npu_tops = npu;
  cpu.spec_sources = [source];
  cpu.scores = { single: null, multi: null };
  cpu.score_meta = { method: "pending" };
  return { cpu };
}

// Fila de la página de APUs AMD: el modelo trae la marca ("A12-9800", "Athlon X4 950",
// "E2-9000") y los núcleos van como "[módulos]núcleos" ("[2]4") o solo "4".
function apuRowToCpu(headers, row, rule, source) {
  const col = (test) => headers.findIndex(test);
  const get = (test) => { const i = col(test); return i >= 0 ? row[i] : undefined; };
  const clean = (s) => String(s ?? "").replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();

  // "Pro A12-8870" y "A4 PRO-3350B" son las versiones empresariales: mismo chip.
  const name = clean(get((h) => /^Model/i.test(h))).replace(/^PRO\s+/i, "").replace(/\s+PRO-/i, "-");
  if (!name || /^(—|-|n\/a)/i.test(name)) return { skip: "sin nombre" };
  if (rule.platform === "desktop") {
    const socket = clean(get((h) => /^Socket/i.test(h))) || rule.socket;
    if (socket !== "AM4") return { skip: "socket con DDR3" };
  }

  const coresCell = clean(String(get((h) => /CPU \/ .*Cores/i.test(h)) ?? "").replace(/\[[^\]]*\]/g, ""));
  const cores = num(coresCell);
  if (!cores) return { skip: "núcleos ilegibles" };
  const base = num(get((h) => /^CPU \/ Clock (rate \(GHz\) \/ Base|\(GHz\))$/i.test(h)));
  const boost = num(get((h) => /^CPU \/ (Clock rate \(GHz\) \/ Boost|Turbo \(GHz\))$/i.test(h)));
  const watts = allNums(get((h) => /^TDP/i.test(h)));
  const release = parseRelease(get((h) => /^(Released|Release date)/i.test(h))) ?? rule.release;

  const cpu = {
    id: `amd-${slug(name)}`,
    brand: "AMD",
    name,
    aliases: /^[AE]\d+-/.test(name) ? [name.replace("-", " ")] : [],
    platform: rule.platform,
    isa: "x86",
    release,
    architecture: rule.arch,
    cores: { performance: cores, efficiency: 0, threads: cores },
  };
  if (base || boost) cpu.clocks_ghz = { ...(base && { base }), ...(boost && boost > (base ?? 0) && { boost }) };
  if (watts.length) {
    const [min, max] = [Math.min(...watts), Math.max(...watts)];
    cpu.power_w = { base: min, ...(max > min && { max }) };
  }
  cpu.socket = rule.platform === "desktop" ? "AM4" : null;
  cpu.spec_sources = [source];
  cpu.scores = { single: null, multi: null };
  cpu.score_meta = { method: "pending" };
  return { cpu };
}

// "Raphael (7000 series, Zen 4/RDNA2 based)" → "Zen 4 (Raphael)"; "Picasso (…, Zen+/GCN5 based)" → "Zen+ (Picasso)"
function amdArch(section) {
  const codename = section.split(" (")[0].trim();
  const zen = section.match(/Zen ?(\d)?(\+)?/);
  return zen ? `Zen${zen[1] ? ` ${zen[1]}` : ""}${zen[2] ?? ""} (${codename})` : codename;
}

// --- Importación ------------------------------------------------------------
async function importBrand(brand, rules) {
  const file = join(root, "data", "cpus", `${brand.toLowerCase()}.json`);
  const existing = JSON.parse(await readFile(file, "utf8"));
  const byId = new Map(existing.map((c) => [c.id, c]));
  const aliasOwner = new Map(existing.flatMap((c) => [c.name, ...c.aliases].map((a) => [slug(a), c.id])));
  const stats = { added: 0, kept: 0, skipped: {} };
  const raws = new Map();

  for (const rule of rules) {
    if (!raws.has(rule.file)) raws.set(rule.file, JSON.parse(await readFile(join(root, "data", "raw", `${rule.file}.json`), "utf8")));
    const raw = raws.get(rule.file);
    let tables = raw.tables.filter((t) => rule.section.test(t.section));
    if (rule.occurrence) tables = tables.slice(rule.occurrence - 1, rule.occurrence);
    if (!tables.length) console.warn(`  ! ${rule.file}: ninguna tabla coincide con ${rule.section}${rule.occurrence ? ` (aparición ${rule.occurrence})` : ""}`);
    for (const table of tables) {
      for (const row of table.rows) {
        const { cpu, skip } = rule.apu
          ? apuRowToCpu(table.headers, row, rule, raw.source)
          : rowToCpu(table.headers, row, { ...rule, sectionText: table.section }, brand, raw.source);
        if (skip) {
          stats.skipped[skip] = (stats.skipped[skip] ?? 0) + 1;
          if (verbose) console.log(`  - omitida (${skip}) [${table.section}]: ${row.slice(0, 3).join(" | ")}`);
          continue;
        }
        if (byId.has(cpu.id)) { stats.kept++; continue; }
        cpu.aliases = cpu.aliases.filter((a) => !aliasOwner.has(slug(a)));
        if (aliasOwner.has(slug(cpu.name))) { stats.skipped["nombre duplicado"] = (stats.skipped["nombre duplicado"] ?? 0) + 1; continue; }
        for (const a of [cpu.name, ...cpu.aliases]) aliasOwner.set(slug(a), cpu.id);
        byId.set(cpu.id, cpu);
        stats.added++;
      }
    }
  }

  const list = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  if (!dry) await writeFile(file, formatJson(list));
  const skipped = Object.entries(stats.skipped).map(([k, v]) => `${v} ${k}`).join(", ") || "ninguna";
  console.log(`${dry ? "[dry] " : ""}${brand}: ${stats.added} nuevas, ${stats.kept} ya existían, filas omitidas: ${skipped} → ${list.length} en total`);
}

await importBrand("Intel", INTEL);
await importBrand("AMD", [...AMD, ...AMD_APU]);
