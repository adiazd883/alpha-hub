import { getSheets } from "@/lib/sheets";

/*
 * Entregas del equipo GMC (Gov Branch), Sheet "RFE - CELULA GB".
 *
 * - GMC: casos VAWA o decisions con deadline. MEMBER GMC = N/A
 *   significa que no necesita GMC y no se trabaja.
 * - NON VAWA: TEAM solo "GERSON" = full GMC; con alguien más =
 *   compartido. Cada modo usa sus propias columnas.
 * - OTHER: COMMITMENT es la fecha esperada; no tiene estatus.
 * - Rehab: la columna de colaborador de Rehab ("REHAB & 485" en
 *   GMC y NON VAWA, "COLAB REHAB" en OTHER) genera una entrega
 *   aparte para esa persona, con las fechas y estatus de la fila.
 *   La pestaña REHAB no se usa.
 *
 * Al navegador solo sale lo necesario para el calendario.
 */
const GMC_SPREADSHEET_ID =
  process.env.GMC_SPREADSHEET_ID ||
  "1T3HrAB-P6lAnTnj7qSCCZOq8vEMJHCqDeV4T-F9vH6Y";

export const GMC_STATUS_OPTIONS = ["WORKING", "READY", "SPECIAL CASE"];

export type GmcTab = "GMC" | "NON VAWA" | "OTHER";

export const GMC_TABS: GmcTab[] = ["GMC", "NON VAWA", "OTHER"];

export type GmcField = "status" | "expected" | "done" | "link";

// Columnas (letra) de cada dato; null = la pestaña no lo tiene.
type Columns = {
  cliente: string;
  id: string | null;
  receipt: string | null;
  deadline: string | null;
  member: string;
} & Record<GmcField, string | null>;

const TAB_CONFIG: Record<GmcTab, { headerRow: number; lastCol: string }> = {
  GMC: { headerRow: 2, lastCol: "AH" },
  "NON VAWA": { headerRow: 2, lastCol: "BA" },
  OTHER: { headerRow: 1, lastCol: "Z" },
};

const GMC_COLUMNS: Columns = {
  cliente: "B",
  id: "C",
  receipt: "D",
  deadline: "G",
  member: "K",
  status: "M",
  expected: "O", // NEW EXPECTED DONE: la pone el Admin
  done: "P",
  link: "R",
};

// Compartido: sección GOV. BRANCH (R–V). La columna REHAB & 485 (S) se
// detecta por título aparte, por eso STATUS/EXPECTED/DONE son T/U/V.
const NON_VAWA_SHARED: Columns = {
  cliente: "A",
  id: "B",
  receipt: "C",
  deadline: "F",
  member: "R", // GOV. BRANCH · MEMBER
  status: "T", // GOV. BRANCH · STATUS
  expected: "U", // GOV. BRANCH · EXPECTED DONE
  done: "V", // GOV. BRANCH · DONE
  link: null,
};

const OTHER_COLUMNS: Columns = {
  cliente: "A",
  id: null,
  receipt: null,
  deadline: null,
  member: "F",
  status: null,
  expected: "D", // COMMITMENT
  done: "H",
  link: "I",
};

const NON_VAWA_TEAM = "L";
const NON_VAWA_TYPE = "J";
const NON_VAWA_FORM = "K";
const GMC_CELULA = "I";
const GMC_NOID = "W";
const OTHER_TYPE = "E";
// Columna sin título: "email" en un caso sin COLAB = ya está done.
const OTHER_DONE_MARK = "J";

export type GmcItem = {
  key: string; // "<tab>:<fila>"
  tab: GmcTab;
  row: number;
  cliente: string;
  clienteId: string;
  receipt: string;
  // GMC: célula de origen; NON VAWA: Full / Compartido; OTHER: TYPE
  tipo: string;
  detalle: string;
  member: string;
  // "rehab" = la entrega de Rehab de la fila, a nombre de su colaborador.
  parte: "principal" | "rehab";
  // Colaborador de Rehab (en la entrega de Rehab, el principal).
  rehab: string;
  deadline: string | null;
  expected: string | null;
  done: string | null;
  status: string;
  link: string;
  // Qué se puede editar en esta fila.
  editable: GmcField[];
};

export type GmcData = {
  items: GmcItem[];
  statusOptions: string[];
};

function colIndex(letter: string) {
  return letter
    .split("")
    .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

const text = (v: unknown) =>
  (v === null || v === undefined ? "" : String(v)).trim();

// Alias de colaboradores: misma persona con otro nombre. Se unifica para
// que la rendición cuente sus entregas juntas.
const NAME_ALIASES: Record<string, string> = {
  YARETH: "MARTHA",
};
function canonName(name: string): string {
  return NAME_ALIASES[name.trim().toUpperCase()] || name;
}

const MONTHS: Record<string, number> = {
  enero: 1, ene: 1, febrero: 2, feb: 2, marzo: 3, mar: 3, abril: 4, abr: 4,
  mayo: 5, may: 5, junio: 6, jun: 6, julio: 7, jul: 7, agosto: 8, ago: 8,
  septiembre: 9, setiembre: 9, sep: 9, sept: 9, octubre: 10, oct: 10,
  noviembre: 11, nov: 11, diciembre: 12, dic: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");

// Año de referencia para fechas en texto sin año (p.ej. "22 de abril"):
// el primer año que aparezca en la fila, o el año actual.
function rowYear(row: unknown[]): number {
  for (const cell of row) {
    const m = String(cell ?? "").match(/\b(20\d{2})\b/);
    if (m) return Number(m[1]);
  }
  return new Date().getUTCFullYear();
}

/*
 * Fechas: con UNFORMATTED_VALUE las fechas reales llegan como número de serie,
 * pero varias celdas están escritas como TEXTO en español ("miércoles, 22 de
 * abril", "7-abr-2026", "abril 7, 2026"). Se parsean todas. Si el texto no
 * trae año, se usa `refYear`.
 */
function isoDate(v: unknown, refYear?: number): string | null {
  if (typeof v === "number") {
    if (v <= 0) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  if (typeof v !== "string") return null;
  let s = v.trim().toLowerCase();
  if (!s || /^(n\/?a|-+|tbd|pendiente|na)$/i.test(s)) return null;
  const year = refYear ?? new Date().getUTCFullYear();

  // ISO: 2026-04-22
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  // quita día de la semana al inicio: "miércoles, " / "lun "
  s = s.replace(/^[a-záéíóúñü]+\.?,?\s+/, "");

  // "22 de abril" / "22 de abril de 2026"
  m = s.match(/(\d{1,2})\s+de\s+([a-záéíóúü]+)(?:\s+de\s+(\d{4}))?/);
  if (m && MONTHS[m[2]]) {
    return `${m[3] ? Number(m[3]) : year}-${pad(MONTHS[m[2]])}-${pad(Number(m[1]))}`;
  }
  // "7-abr-2026" / "7 abr 2026"
  m = s.match(/(\d{1,2})[-\s]([a-záéíóúü]+)[-\s](\d{4})/);
  if (m && MONTHS[m[2]]) return `${m[3]}-${pad(MONTHS[m[2]])}-${pad(Number(m[1]))}`;
  // "abril 7, 2026" / "feb 13, 2026"
  m = s.match(/([a-záéíóúü]+)\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS[m[1]]) return `${m[3]}-${pad(MONTHS[m[1]])}-${pad(Number(m[2]))}`;

  return null;
}

function quoted(tab: GmcTab) {
  return `'${tab.replace(/'/g, "''")}'`;
}

// La columna de Rehab se busca por su título, no por letra:
// "REHAB & 485" (GMC, NON VAWA) o "COLAB REHAB" (OTHER).
function rehabColumn(header: unknown[]): number {
  const norm = header.map((h) => text(h).toUpperCase().replace(/\s+/g, " "));
  const exact = norm.findIndex((h) => h === "REHAB & 485" || h === "COLAB REHAB");
  if (exact >= 0) return exact;
  return norm.findIndex((h) => /REHAB/.test(h) && !/LINK|DONE|STATUS|FECHA|DATE/.test(h));
}

function columnsFor(tab: GmcTab): Columns {
  if (tab === "GMC") return GMC_COLUMNS;
  if (tab === "OTHER") return OTHER_COLUMNS;
  // NON VAWA: la entrega y asignación viven en GOV. BRANCH (R–V), para full y
  // compartido por igual. (La etiqueta Full/Compartido se sigue mostrando.)
  return NON_VAWA_SHARED;
}

// TEAM con solo "GERSON" = full GMC; con alguien más = compartido.
function isFullNonVawa(row: unknown[]) {
  const team = text(row[colIndex(NON_VAWA_TEAM)]).toUpperCase();
  return team.split(/[,/&]| Y /).filter((s) => s.trim()).length <= 1;
}

function toItem(
  tab: GmcTab,
  row: unknown[],
  rowNumber: number,
  rehabCol = -1
): GmcItem | null {
  const cols = columnsFor(tab);
  const get = (letter: string | null) => (letter ? row[colIndex(letter)] : "");
  const refYear = rowYear(row);

  const cliente = text(get(cols.cliente));
  if (!cliente) return null;

  const member = canonName(text(get(cols.member)));
  const rawStatus = text(get(cols.status)).toUpperCase();

  // GMC y NON VAWA: si el STATUS es N/A (no necesita GMC) o SPECIAL CASE,
  // no cuenta como entrega.
  if (
    (tab === "GMC" || tab === "NON VAWA") &&
    /^(N\/?A|SPECIAL CASE)$/.test(rawStatus)
  ) {
    return null;
  }

  // OTHER ya resuelto por email, sin colaborador: no se considera.
  if (tab === "OTHER" && !member && /email/i.test(text(get(OTHER_DONE_MARK)))) {
    return null;
  }

  const done = isoDate(get(cols.done), refYear);

  let tipo = "";
  let detalle = "";
  if (tab === "GMC") {
    tipo = text(get(GMC_CELULA));
    detalle = text(get(GMC_NOID)).toUpperCase() === "TRUE" ? "NOID/NOIR" : "";
  } else if (tab === "NON VAWA") {
    tipo = isFullNonVawa(row) ? "Full GMC" : "Compartido";
    detalle = [text(get(NON_VAWA_TYPE)), text(get(NON_VAWA_FORM))]
      .filter(Boolean)
      .join(" · ");
  } else {
    tipo = text(get(OTHER_TYPE));
  }

  const editable = (["expected", "status", "done", "link"] as GmcField[]).filter(
    (f) => cols[f] !== null
  );

  return {
    key: `${tab}:${rowNumber}`,
    tab,
    row: rowNumber,
    cliente,
    clienteId: text(get(cols.id)),
    receipt: text(get(cols.receipt)),
    tipo,
    detalle,
    member,
    parte: "principal",
    rehab: rehabCol >= 0 ? rehabName(row[rehabCol]) : "",
    deadline: isoDate(get(cols.deadline), refYear),
    expected: isoDate(get(cols.expected), refYear),
    done,
    // OTHER no tiene estatus: se deduce de la fecha de entrega.
    status:
      cols.status === null ? (done ? "READY" : "WORKING") : rawStatus,
    link: text(get(cols.link)),
    editable,
  };
}

// Vacío, N/A o guion = no lleva Rehab.
function rehabName(v: unknown) {
  const name = text(v);
  return /^(n\/?a|-+|no|ninguno)$/i.test(name) ? "" : canonName(name);
}

// La fila y, si tiene colaborador de Rehab, su entrega de Rehab.
function toItems(tab: GmcTab, row: unknown[], rowNumber: number, rehabCol: number) {
  const item = toItem(tab, row, rowNumber, rehabCol);
  if (!item) return [];
  if (!item.rehab) return [item];
  return [
    item,
    {
      ...item,
      key: `${item.key}:rehab`,
      parte: "rehab" as const,
      member: item.rehab,
      rehab: item.member,
    },
  ];
}

export async function loadGmc(): Promise<GmcData> {
  const sheets = await getSheets();

  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: GMC_SPREADSHEET_ID,
    ranges: GMC_TABS.map((t) => `${quoted(t)}!A1:${TAB_CONFIG[t].lastCol}`),
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });

  const items: GmcItem[] = [];
  (res.data.valueRanges || []).forEach((range, i) => {
    const tab = GMC_TABS[i];
    const { headerRow } = TAB_CONFIG[tab];
    const values = (range.values || []) as unknown[][];
    const rehabCol = rehabColumn(values[headerRow - 1] || []);
    values.slice(headerRow).forEach((row, j) => {
      items.push(...toItems(tab, row, headerRow + j + 1, rehabCol));
    });
  });

  return { items, statusOptions: GMC_STATUS_OPTIONS };
}

/*
 * Guarda un dato de una fila. Antes de escribir revisa que la
 * fila siga siendo del mismo cliente, por si alguien insertó o
 * borró filas en la Sheet mientras tanto.
 */
export async function updateGmc(input: {
  tab: GmcTab;
  row: number;
  cliente: string;
  field: GmcField;
  value: string;
}) {
  const { tab, row, cliente, field, value } = input;
  const sheets = await getSheets();

  const { headerRow, lastCol } = TAB_CONFIG[tab];
  const current = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: GMC_SPREADSHEET_ID,
    ranges: [
      `${quoted(tab)}!A${headerRow}:${lastCol}${headerRow}`,
      `${quoted(tab)}!A${row}:${lastCol}${row}`,
    ],
    valueRenderOption: "UNFORMATTED_VALUE",
  });
  const [headerRange, rowRange] = current.data.valueRanges || [];
  const rehabCol = rehabColumn((headerRange?.values?.[0] || []) as unknown[]);
  const cells = (rowRange?.values?.[0] || []) as unknown[];
  const cols = columnsFor(tab);

  if (text(cells[colIndex(cols.cliente)]) !== cliente.trim()) {
    throw new Error("La fila cambió en la Sheet. Recarga e intenta de nuevo.");
  }

  const column = cols[field];
  if (!column) {
    throw new Error("Este dato no se puede editar en esta pestaña");
  }

  await sheets.spreadsheets.values.update({
    spreadsheetId: GMC_SPREADSHEET_ID,
    range: `${quoted(tab)}!${column}${row}`,
    // USER_ENTERED: "2026-11-14" se guarda como fecha real.
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [[value]] },
  });

  const updated = [...cells];
  updated[colIndex(column)] = value;
  return itemsFromWrite(tab, updated, row, rehabCol, field, value);
}

// La fila ya escrita (principal y Rehab), con la fecha como texto ISO.
function itemsFromWrite(
  tab: GmcTab,
  cells: unknown[],
  row: number,
  rehabCol: number,
  field: GmcField,
  value: string
) {
  return toItems(tab, cells, row, rehabCol).map((item) => {
    if (field === "expected") item.expected = value || null;
    if (field === "done") {
      item.done = value || null;
      if (tab === "OTHER") item.status = value ? "READY" : "WORKING";
    }
    return item;
  });
}
