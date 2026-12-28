"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { GmcData, GmcField, GmcItem, GmcTab } from "@/lib/gmc";

/*
 * Entregas del equipo GMC (Gov Branch): calendario por semana y
 * tabla editable, igual que el equipo de Alpha y Gamma. Lee y
 * escribe la Sheet "RFE - CELULA GB" (GMC, NON VAWA, OTHER).
 */

const WEEK_DAYS = ["LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB", "DOM"];
const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];
const SHORT_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

type Estado = "pendientes" | "entregadas" | "todas";

// Fechas como "YYYY-MM-DD" en hora local, sin zonas horarias.
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const parse = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - start.getTime()) / 86400000 + 1) / 7);
}

function fmt(s: string | null) {
  if (!s) return "—";
  const [y, m, d] = s.split("-").map(Number);
  return `${d} ${SHORT_MONTHS[m - 1]} ${String(y).slice(2)}`;
}

// READY cuenta como entregada aunque no tenga fecha de entrega.
const delivered = (i: GmcItem) => !!i.done || i.status === "READY";

// Día en el calendario: la fecha esperada; si no tiene, el día que se entregó.
const calendarDate = (i: GmcItem) => i.expected || i.done;

// OTHER se divide por su TYPE: Full GMC, Compartido o Gov. Req.
type OtherKind = "Full GMC" | "Compartido" | "Gov Req";

function otherKind(i: GmcItem): OtherKind {
  if (/GOV/i.test(i.tipo)) return "Gov Req";
  return /COMPART/i.test(i.tipo) ? "Compartido" : "Full GMC";
}

// Filtro de pestañas: OTHER va separado en sus tres tipos.
const SEGMENTS = [
  "GMC",
  "NON VAWA",
  "OTHER · Full GMC",
  "OTHER · Compartido",
  "OTHER · Gov Req",
] as const;

type Segment = (typeof SEGMENTS)[number];

const segment = (i: GmcItem): Segment =>
  i.tab === "OTHER" ? (`OTHER · ${otherKind(i)}` as Segment) : i.tab;

// Tipo de caso: GMC = VAWA DD, OTHER = VAWA NDD (Full / Compartido) o Gov Request, NON VAWA.
const CATEGORIES = [
  "VAWA DD",
  "VAWA NDD · Full GMC",
  "VAWA NDD · Compartido",
  "Gov Request",
  "Non VAWA",
  "Rehab",
] as const;

type Category = (typeof CATEGORIES)[number];

function category(i: GmcItem): Category {
  if (i.parte === "rehab") return "Rehab";
  if (i.tab === "GMC") return "VAWA DD";
  if (i.tab === "NON VAWA") return "Non VAWA";
  const kind = otherKind(i);
  return kind === "Gov Req" ? "Gov Request" : `VAWA NDD · ${kind}`;
}

const tabTag = (tab: GmcTab) => (tab === "NON VAWA" ? "NV" : tab === "GMC" ? "GMC" : "OTH");

// Etiqueta corta: la entrega de Rehab lleva "RH" junto a su pestaña.
const itemTag = (i: GmcItem) => (i.parte === "rehab" ? `${tabTag(i.tab)} · RH` : tabTag(i.tab));

export default function Gmc() {
  const [data, setData] = useState<(GmcData & { editFields: GmcField[] }) | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  const [view, setView] = useState<"calendar" | "table" | "monthly" | "accountability">("calendar");
  const [segments, setSegments] = useState<Segment[]>([...SEGMENTS]);
  const [member, setMember] = useState("todos");
  const [tipo, setTipo] = useState<"todos" | Category>("todos");
  const [estado, setEstado] = useState<Estado>("todas");
  const [query, setQuery] = useState("");
  // Tabla: semana (lunes) de la fecha esperada, o de entrega si no tiene.
  const [week, setWeek] = useState("todas");
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/gmc", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No se pudo cargar GMC");
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 2500);
    return () => clearTimeout(t);
  }, [notice]);

  async function save(item: GmcItem, field: GmcField, value: string) {
    setSaving(`${item.key}:${field}`);
    setError("");
    try {
      const res = await fetch("/api/gmc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tab: item.tab, row: item.row, cliente: item.cliente, field, value }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No se pudo guardar");
      setData((prev) =>
        prev && {
          ...prev,
          // La fila puede traer dos entregas (principal y Rehab).
          items: (() => {
            const same = (x: GmcItem) => x.tab === item.tab && x.row === item.row;
            const fresh: GmcItem[] = json.items || [];
            const at = prev.items.findIndex(same);
            if (at < 0 || !fresh.length) return prev.items;
            const rest = prev.items.filter((x) => !same(x));
            return [...rest.slice(0, at), ...fresh, ...rest.slice(at)];
          })(),
        }
      );
      setNotice("Guardado en la Sheet");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setSaving(null);
    }
  }

  const today = iso(new Date());
  const items = data?.items || [];

  const members = useMemo(
    () =>
      [...new Set(items.map((i) => i.member || "Sin asignar"))].sort((a, b) =>
        a.localeCompare(b)
      ),
    [items]
  );

  // Filtros comunes; la vista mensual ignora el de pendientes/entregadas.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (i) =>
        segments.includes(segment(i)) &&
        (member === "todos" || (i.member || "Sin asignar") === member) &&
        (tipo === "todos" || category(i) === tipo) &&
        (!q ||
          `${i.cliente} ${i.clienteId} ${i.receipt} ${i.member}`.toLowerCase().includes(q))
    );
  }, [items, segments, member, tipo, query]);

  const visible = useMemo(
    () =>
      filtered.filter(
        (i) => estado === "todas" || (estado === "entregadas") === delivered(i)
      ),
    [filtered, estado]
  );

  // Indicadores de la semana en curso (lunes a domingo).
  const weekStart = iso(mondayOf(new Date()));
  const weekEnd = iso(addDays(mondayOf(new Date()), 6));
  const inWeek = (s: string | null) => !!s && s >= weekStart && s <= weekEnd;
  const kpis = {
    semana: visible.filter((i) => inWeek(i.expected)).length,
    entregadasSemana: visible.filter((i) => inWeek(i.done)).length,
    // Backlog real: solo lo de semanas anteriores (la semana en curso aún no vence).
    vencidas: visible.filter((i) => !delivered(i) && i.expected && i.expected < weekStart).length,
    proximas: visible.filter((i) => !delivered(i) && !!i.expected && i.expected > weekEnd).length,
  };

  // Inventario: lo que sigue sin entregar; un cliente cuenta una vez.
  const pendientes = visible.filter((i) => !delivered(i));
  const inventario = new Set(pendientes.map((i) => i.cliente.toUpperCase())).size;
  const desglose = CATEGORIES.map((c) => ({
    label: c,
    count: pendientes.filter((i) => category(i) === c).length,
  }));

  // Semanas del mes, de lunes a domingo.
  const weeks = useMemo(() => {
    const first = mondayOf(month);
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const out: Date[][] = [];
    for (let d = first; d <= last; d = addDays(d, 7)) {
      out.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
    }
    return out;
  }, [month]);

  const byDay = useMemo(() => {
    const map = new Map<string, GmcItem[]>();
    visible.forEach((i) => {
      const day = calendarDate(i);
      if (!day) return;
      map.set(day, [...(map.get(day) || []), i]);
    });
    return map;
  }, [visible]);

  const weekOptions = useMemo(() => {
    const current = iso(mondayOf(new Date()));
    const keys = new Set<string>();
    visible.forEach((i) => {
      const day = calendarDate(i);
      if (day) keys.add(iso(mondayOf(parse(day))));
    });
    return [...keys]
      .sort((a, b) => b.localeCompare(a))
      .map((key) => ({
        key,
        label: `Sem ${isoWeek(parse(key))} · ${fmt(key)} – ${fmt(iso(addDays(parse(key), 6)))}${key === current ? " (esta semana)" : ""}`,
      }));
  }, [visible]);

  const tableRows = visible
    .filter((i) => {
      if (week === "todas") return true;
      const day = calendarDate(i);
      return !!day && iso(mondayOf(parse(day))) === week;
    })
    .sort(
    (a, b) =>
      Number(delivered(a)) - Number(delivered(b)) ||
      (a.expected || "9999").localeCompare(b.expected || "9999") ||
      a.cliente.localeCompare(b.cliente)
  );

  function weekSummary(week: Date[]) {
    const start = iso(week[0]);
    const end = iso(week[6]);
    const events = visible.filter((i) => {
      const day = calendarDate(i);
      return !!day && day >= start && day <= end;
    });
    const done = events.filter(delivered).length;
    const counts = new Map<string, number>();
    events.forEach((i) => counts.set(i.member || "Sin asignar", (counts.get(i.member || "Sin asignar") || 0) + 1));
    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const max = rows[0]?.[1] || 1;

    return (
      <div className="calendarWeekSummary">
        <span className="weekSummaryLabel">Sem {isoWeek(week[0])}</span>
        <strong className="weekSummaryTotal">{events.length}</strong>
        <span className="weekSummarySub">
          {events.length === 1 ? "entrega" : "entregas"}
          {done > 0 && ` · ${done} ✓`}
        </span>
        {rows.length > 0 && (
          <ul className="weekSummaryBreakdown">
            {rows.slice(0, 6).map(([name, count]) => (
              <li key={name} title={`${name}: ${count}`}>
                <span className="weekSummaryName">{name}</span>
                <span className="weekSummaryBar">
                  <i style={{ width: `${(count / max) * 100}%` }} />
                </span>
                <b>{count}</b>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 6 && (
          <span
            className="weekSummaryMore"
            title={rows.slice(6).map(([n, c]) => `${n}: ${c}`).join("\n")}
          >
            +{rows.length - 6} más
          </span>
        )}
      </div>
    );
  }

  const editFields = data?.editFields || [];
  const busy = (item: GmcItem, field: GmcField) => saving === `${item.key}:${field}`;

  return (
    <>
      <header className="pageHeader">
        <div>
          <p className="eyebrow">CÉLULA GMC · GOV BRANCH</p>
          <h1>Entregas GMC</h1>
          <p>Entregas del equipo GMC: pestañas GMC, NON VAWA y OTHER de la Sheet de Gov Branch.</p>
        </div>

        <button className="refreshButton" onClick={load}>
          ↻ Refresh
        </button>
      </header>

      {error && <div className="errorBanner">{error}</div>}
      {notice && <div className="gmNotice">✓ {notice}</div>}

      {loading && !data ? (
        <div className="loadingCard">Cargando GMC…</div>
      ) : (
        data && (
          <>
            <div className="gmKpis">
              <div className="gmKpiHero">
                <span>Clientes en inventario</span>
                <strong>{inventario}</strong>
                <small>{pendientes.length} entregas pendientes</small>
                <ul className="gmBreakdown">
                  {desglose.map((d) => (
                    <li key={d.label}>
                      {d.label} <b>{d.count}</b>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span>Entregas esta semana</span>
                <strong>{kpis.semana}</strong>
              </div>
              <div>
                <span>Entregadas esta semana</span>
                <strong>{kpis.entregadasSemana}</strong>
              </div>
              <div className={kpis.vencidas ? "gmKpiAlert" : ""}>
                <span>Vencidas sin entregar</span>
                <strong>{kpis.vencidas}</strong>
              </div>
              <div>
                <span>Próximas entregas</span>
                <strong>{kpis.proximas}</strong>
                <small>después de esta semana</small>
              </div>
            </div>

            <div className="teamViewToolbar">
              <div className="teamViewSwitch">
                <button
                  className={view === "calendar" ? "teamViewButton active" : "teamViewButton"}
                  onClick={() => setView("calendar")}
                >
                  <span>▦</span>
                  Calendario
                </button>
                <button
                  className={view === "table" ? "teamViewButton active" : "teamViewButton"}
                  onClick={() => setView("table")}
                >
                  <span>≡</span>
                  Tabla
                </button>
                <button
                  className={view === "monthly" ? "teamViewButton active" : "teamViewButton"}
                  onClick={() => setView("monthly")}
                >
                  <span>▥</span>
                  Mensual
                </button>
                <button
                  className={view === "accountability" ? "teamViewButton active" : "teamViewButton"}
                  onClick={() => setView("accountability")}
                >
                  <span>✓</span>
                  Rendición
                </button>
              </div>

              <div className="gmFilters">
                <div className="gmChips" role="group" aria-label="Pestañas">
                  {SEGMENTS.map((t) => {
                    const on = segments.includes(t);
                    const count = items.filter((i) => segment(i) === t).length;
                    return (
                      <button
                        key={t}
                        className={on ? "active" : ""}
                        aria-pressed={on}
                        title={on ? "Quitar del filtro" : "Agregar al filtro"}
                        onClick={() =>
                          setSegments((prev) =>
                            on ? prev.filter((x) => x !== t) : SEGMENTS.filter((x) => x === t || prev.includes(x))
                          )
                        }
                      >
                        {t} <span className="gmChipCount">{count}</span>
                      </button>
                    );
                  })}
                </div>

                <select value={member} onChange={(e) => setMember(e.target.value)} aria-label="Colaborador">
                  <option value="todos">Todo el equipo</option>
                  {members.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>

                <select value={tipo} onChange={(e) => setTipo(e.target.value as "todos" | Category)} aria-label="Tipo">
                  <option value="todos">Todos los tipos</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                {(view === "calendar" || view === "table") && (
                  <select value={estado} onChange={(e) => setEstado(e.target.value as Estado)} aria-label="Estado">
                    <option value="todas">Todas</option>
                    <option value="pendientes">Pendientes</option>
                    <option value="entregadas">Entregadas</option>
                  </select>
                )}

                {view === "table" && (
                  <select value={week} onChange={(e) => setWeek(e.target.value)} aria-label="Semana">
                    <option value="todas">Todas las semanas</option>
                    {weekOptions.map((w) => (
                      <option key={w.key} value={w.key}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  className="gmSearch"
                  value={query}
                  placeholder="Buscar cliente, ID, recibo…"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>

            {view === "accountability" ? (
              <GmcAccountability items={filtered} />
            ) : view === "monthly" ? (
              <MonthlyView items={filtered} />
            ) : view === "calendar" ? (
              <section className="calendarCard">
                <div className="calendarToolbar">
                  <div className="calendarTitle">
                    <h2>
                      {MONTHS[month.getMonth()]} {month.getFullYear()}
                    </h2>
                    <span>
                      Por fecha esperada; si no tiene, por fecha de entrega
                      {editFields.length ? " · edita fechas y estatus en Tabla" : ""}
                    </span>
                  </div>

                  <div className="calendarControls">
                    <button onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
                    <button
                      className="todayButton"
                      onClick={() => {
                        const now = new Date();
                        setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                      }}
                    >
                      Hoy
                    </button>
                    <button onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
                  </div>
                </div>

                <div className="calendarWeekHeader calendarGridWithSummary">
                  {WEEK_DAYS.map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                  <div>SEMANA</div>
                </div>

                <div className="calendarGrid calendarGridWithSummary">
                  {weeks.map((week) => (
                    <Fragment key={iso(week[0])}>
                      {week.map((day) => {
                        const key = iso(day);
                        const events = byDay.get(key) || [];
                        // El backlog (rojo) solo cuenta cuando la semana ya
                        // pasó: dentro de la semana en curso, aunque el día ya
                        // haya pasado, la entrega sigue siendo de "esta semana".
                        const dayWeekStart = iso(mondayOf(day));
                        return (
                          <div
                            key={key}
                            className={`calendarDay ${day.getMonth() !== month.getMonth() ? "outsideMonth" : ""}`}
                          >
                            <div className="calendarDayNumber">
                              <span className={key === today ? "todayNumber" : ""}>{day.getDate()}</span>
                            </div>
                            <div className="calendarEvents">
                              {events.map((i) => (
                                <button
                                  key={i.key}
                                  className={`calendarEvent ${
                                    delivered(i)
                                      ? "calendarEventDelivered"
                                      : dayWeekStart < weekStart
                                        ? "calendarEventBacklog"
                                        : dayWeekStart === weekStart
                                          ? "calendarEventPending"
                                          : "calendarEventFuture"
                                  } ${!delivered(i) && !i.member ? "calendarEventUnassigned" : ""}`}
                                  title={`${i.tab}${i.parte === "rehab" ? " · Rehab" : ""} · ${i.tipo} · ${i.cliente}`}
                                  onClick={() => {
                                    setQuery(i.cliente);
                                    setView("table");
                                  }}
                                >
                                  <strong>
                                    <b className="teamStageTag">{itemTag(i)}</b>
                                    {i.cliente}
                                  </strong>
                                  {delivered(i) ? (
                                    <span className="deliveredEventLabel">✓ {i.done ? "Entregado" : "Ready"}</span>
                                  ) : !i.member ? (
                                    <span className="unassignedEventLabel">Sin asignar</span>
                                  ) : (
                                    <span>
                                      {i.member}
                                      {i.status ? ` · ${i.status}` : ""}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                      {weekSummary(week)}
                    </Fragment>
                  ))}
                </div>
              </section>
            ) : (
              <section className="gmTableCard">
                <div className="gmTableWrap">
                  <table className="gmTable">
                    <thead>
                      <tr>
                        <th>Pestaña</th>
                        <th>Cliente</th>
                        <th>Colaborador</th>
                        <th>Fecha esperada</th>
                        <th>Estatus</th>
                        <th>Entregado</th>
                        <th>Link</th>
                        <th>Deadline</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tableRows.map((i) => {
                        const late = !delivered(i) && !!i.expected && i.expected < today;
                        const can = (f: GmcField) => editFields.includes(f) && i.editable.includes(f);
                        return (
                          <tr key={i.key} className={delivered(i) ? "gmDone" : late ? "gmLate" : ""}>
                            <td>
                              <b className="teamStageTag">{itemTag(i)}</b>
                              <div className="gmSub">{i.tipo}</div>
                            </td>
                            <td>
                              <strong>{i.cliente}</strong>
                              <div className="gmSub">
                                {[
                                  i.clienteId && `ID ${i.clienteId}`,
                                  i.receipt,
                                  i.detalle,
                                  i.rehab && (i.parte === "rehab" ? `Principal: ${i.rehab}` : `Rehab: ${i.rehab}`),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            </td>
                            <td>{i.member || <span className="gmMuted">Sin asignar</span>}</td>
                            <td>
                              {can("expected") ? (
                                <input
                                  type="date"
                                  value={i.expected || ""}
                                  disabled={busy(i, "expected")}
                                  onChange={(e) => save(i, "expected", e.target.value)}
                                />
                              ) : (
                                fmt(i.expected)
                              )}
                            </td>
                            <td>
                              {can("status") ? (
                                <select
                                  value={i.status}
                                  disabled={busy(i, "status")}
                                  onChange={(e) => save(i, "status", e.target.value)}
                                >
                                  {!data.statusOptions.includes(i.status) && (
                                    <option value={i.status}>{i.status || "—"}</option>
                                  )}
                                  {data.statusOptions.map((s) => (
                                    <option key={s} value={s}>
                                      {s}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="gmStatus">{i.status || "—"}</span>
                              )}
                            </td>
                            <td>
                              {can("done") ? (
                                <input
                                  type="date"
                                  value={i.done || ""}
                                  disabled={busy(i, "done")}
                                  onChange={(e) => save(i, "done", e.target.value)}
                                />
                              ) : (
                                fmt(i.done)
                              )}
                            </td>
                            <td>
                              {can("link") ? (
                                <LinkCell item={i} busy={busy(i, "link")} onSave={(v) => save(i, "link", v)} />
                              ) : i.link.startsWith("http") ? (
                                <a href={i.link} target="_blank" rel="noreferrer">
                                  Abrir
                                </a>
                              ) : (
                                <span className="gmMuted">{i.link || "—"}</span>
                              )}
                            </td>
                            <td>{fmt(i.deadline)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!tableRows.length && <div className="gmEmpty">No hay entregas con estos filtros.</div>}
                </div>
              </section>
            )}
          </>
        )
      )}
    </>
  );
}

// Link: se guarda al salir del campo o con Enter.
function LinkCell({
  item,
  busy,
  onSave,
}: {
  item: GmcItem;
  busy: boolean;
  onSave: (v: string) => void;
}) {
  const [value, setValue] = useState(item.link);
  useEffect(() => setValue(item.link), [item.link]);
  const commit = () => value.trim() !== item.link && onSave(value.trim());

  return (
    <div className="gmLink">
      <input
        value={value}
        placeholder="https://…"
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {item.link.startsWith("http") && (
        <a href={item.link} target="_blank" rel="noreferrer" aria-label="Abrir link">
          ↗
        </a>
      )}
    </div>
  );
}

/*
 * Entregas del mes: lo entregado (fecha de entrega) por
 * colaborador, por tipo y por semana. READY sin fecha de
 * entrega no se puede ubicar en el mes y no cuenta aquí.
 */
function MonthlyView({ items }: { items: GmcItem[] }) {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const first = iso(month);
  const last = iso(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const done = items.filter((i) => i.done && i.done >= first && i.done <= last);

  // Semanas (lunes a domingo) que tocan el mes, recortadas al mes.
  const weeks: { label: string; range: string; start: string; end: string }[] = [];
  for (let d = mondayOf(month); iso(d) <= last; d = addDays(d, 7)) {
    const start = iso(d) < first ? first : iso(d);
    const endDate = iso(addDays(d, 6)) > last ? last : iso(addDays(d, 6));
    weeks.push({
      label: `Sem ${isoWeek(d)}`,
      range: `${Number(start.slice(8))}–${Number(endDate.slice(8))}`,
      start,
      end: endDate,
    });
  }
  const weekOf = (date: string) => weeks.findIndex((w) => date >= w.start && date <= w.end);

  // Clientes detrás de un número de la tabla.
  const [detail, setDetail] = useState<{ title: string; items: GmcItem[] } | null>(null);

  function pivot(keyOf: (i: GmcItem) => string, order?: readonly string[]) {
    const rows = new Map<string, GmcItem[][]>();
    done.forEach((i) => {
      const key = keyOf(i);
      const cells = rows.get(key) || weeks.map(() => [] as GmcItem[]);
      cells[weekOf(i.done!)].push(i);
      rows.set(key, cells);
    });
    const list = [...rows.entries()].map(([key, cells]) => ({
      key,
      cells,
      counts: cells.map((c) => c.length),
      total: cells.reduce((a, c) => a + c.length, 0),
    }));
    return order
      ? list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
      : list.sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
  }

  const byMember = pivot((i) => i.member || "Sin asignar");
  const byType = pivot(category, CATEGORIES);
  const weekTotals = weeks.map((_, w) => done.filter((i) => weekOf(i.done!) === w).length);
  const onTime = done.filter((i) => i.expected && i.done! <= i.expected).length;
  const late = done.filter((i) => i.expected && i.done! > i.expected).length;
  const maxWeek = Math.max(1, ...weekTotals);

  const table = (title: string, first: string, rows: ReturnType<typeof pivot>) => (
    <section className="gmTableCard gmMonthCard">
      <h3>{title}</h3>
      <div className="gmTableWrap">
        <table className="gmTable gmPivot">
          <thead>
            <tr>
              <th>{first}</th>
              {weeks.map((w) => (
                <th key={w.start}>
                  {w.label}
                  <div className="gmSub">{w.range}</div>
                </th>
              ))}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.key}</td>
                {r.cells.map((cell, w) => (
                  <td key={w} className={cell.length ? "" : "gmMuted"}>
                    {cell.length ? (
                      <button
                        className="gmCount"
                        title="Ver clientes"
                        onClick={() => setDetail({ title: `${r.key} · ${weeks[w].label} (${weeks[w].range})`, items: cell })}
                      >
                        {cell.length}
                      </button>
                    ) : (
                      "·"
                    )}
                  </td>
                ))}
                <td>
                  <button
                    className="gmCount gmCountTotal"
                    title="Ver clientes"
                    onClick={() => setDetail({ title: `${r.key} · todo el mes`, items: r.cells.flat() })}
                  >
                    {r.total}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              {weekTotals.map((t, w) => (
                <td key={w}>{t}</td>
              ))}
              <td>{done.length}</td>
            </tr>
          </tfoot>
        </table>
        {!rows.length && <div className="gmEmpty">No hay entregas en este mes con estos filtros.</div>}
      </div>
    </section>
  );

  return (
    <div className="gmMonthly">
      <div className="calendarToolbar gmMonthToolbar">
        <div className="calendarTitle">
          <h2>
            Entregas de {MONTHS[month.getMonth()].toLowerCase()} {month.getFullYear()}
          </h2>
          <span>Por fecha de entrega · respeta los filtros de arriba</span>
        </div>
        <div className="calendarControls">
          <button onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
          <button
            className="todayButton"
            onClick={() => {
              const now = new Date();
              setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
            }}
          >
            Este mes
          </button>
          <button onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
        </div>
      </div>

      <div className="gmKpis gmMonthKpis">
        <div className="gmKpiHero">
          <span>Entregas del mes</span>
          <strong>{done.length}</strong>
          <ul className="gmBreakdown">
            {byType.map((t) => (
              <li key={t.key}>
                {t.key} <b>{t.total}</b>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <span>A tiempo</span>
          <strong>{onTime}</strong>
          <small>entregada en o antes de la fecha esperada</small>
        </div>
        <div className={late ? "gmKpiAlert" : ""}>
          <span>Con retraso</span>
          <strong>{late}</strong>
          <small>después de la fecha esperada</small>
        </div>
        <div className="gmWeekBars">
          <span>Por semana</span>
          {weeks.map((w, k) => (
            <div key={w.start} title={`${w.label} (${w.range}): ${weekTotals[k]}`}>
              <em>{w.label}</em>
              <i>
                <b style={{ width: `${(weekTotals[k] / maxWeek) * 100}%` }} />
              </i>
              <strong>{weekTotals[k]}</strong>
            </div>
          ))}
        </div>
      </div>

      {table("Por colaborador", "Colaborador", byMember)}
      {table("Por tipo", "Tipo", byType)}

      {detail && (
        <div className="modalOverlay" onMouseDown={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div className="gmDetail" role="dialog" aria-label={detail.title}>
            <header>
              <div>
                <h3>{detail.title}</h3>
                <p>
                  {detail.items.length} {detail.items.length === 1 ? "entrega" : "entregas"}
                </p>
              </div>
              <button className="gmDetailClose" onClick={() => setDetail(null)} aria-label="Cerrar">
                ×
              </button>
            </header>
            <div className="gmTableWrap">
              <table className="gmTable">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Tipo</th>
                    <th>Colaborador</th>
                    <th>Esperada</th>
                    <th>Entregada</th>
                    <th>Link</th>
                  </tr>
                </thead>
                <tbody>
                  {[...detail.items]
                    .sort((a, b) => a.done!.localeCompare(b.done!) || a.cliente.localeCompare(b.cliente))
                    .map((i) => (
                      <tr key={i.key}>
                        <td>
                          <strong>{i.cliente}</strong>
                          <div className="gmSub">
                            {[i.clienteId && `ID ${i.clienteId}`, i.receipt].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td>{category(i)}</td>
                        <td>{i.member || "Sin asignar"}</td>
                        <td>{fmt(i.expected)}</td>
                        <td className={i.expected && i.done! > i.expected ? "gmLateText" : ""}>{fmt(i.done)}</td>
                        <td>
                          {i.link.startsWith("http") ? (
                            <a href={i.link} target="_blank" rel="noreferrer">
                              Abrir
                            </a>
                          ) : (
                            <span className="gmMuted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/*
 * Rendición de cuentas de GMC, con la misma lógica que la de
 * Alpha y Gamma:
 * - Meta: fecha esperada hasta el fin de la semana y que no se
 *   había entregado antes de que empezara (backlog + semana).
 * - Entregas: de la meta, lo entregado dentro de la semana.
 * - Adelantadas: esperadas después, pero entregadas esta semana.
 * Sin fecha esperada se usa la de entrega. READY sin fecha de
 * entrega se toma como entregado en su fecha esperada.
 */
type AccountRow = { item: GmcItem; expected: string; done: string | null };

function GmcAccountability({ items }: { items: GmcItem[] }) {
  // Semana/mes en curso: solo para marcar "en curso". Se puede
  // navegar libremente hacia atrás y hacia adelante.
  const lastWeek = iso(mondayOf(new Date()));
  const [weekSel, setWeekStart] = useState(iso(addDays(mondayOf(new Date()), -7)));
  // Por semana o por mes (mes completo, hasta el mes en curso).
  const [porMes, setPorMes] = useState(false);
  const thisMonth = iso(new Date()).slice(0, 7);
  const [mes, setMes] = useState(thisMonth);
  const finDeMes = (ym: string) => {
    const [y, m] = ym.split("-").map(Number);
    return iso(new Date(y, m, 0));
  };
  const moverMes = (n: number) => {
    const [y, m] = mes.split("-").map(Number);
    setMes(iso(new Date(y, m - 1 + n, 1)).slice(0, 7));
  };
  const weekStart = porMes ? `${mes}-01` : weekSel;
  const weekEnd = porMes ? finDeMes(mes) : iso(addDays(parse(weekSel), 6));
  const periodo = porMes ? "mes" : "semana";

  // Lunes de la semana en curso real. El backlog solo cuenta cuando
  // la semana de la entrega YA terminó: al auditar una semana futura,
  // lo de la semana en curso (que aún no vence) no debe salir como
  // backlog; solo se muestran las entregas con fecha esa semana.
  const currentWeekStart = iso(mondayOf(new Date()));

  const byPerson = new Map<string, Map<Category, { meta: AccountRow[]; advanced: AccountRow[] }>>();
  items.forEach((item) => {
    const expected = item.expected || item.done;
    if (!expected) return;
    const done = item.done || (item.status === "READY" ? expected : null);
    // En la meta de la semana auditada: lo programado dentro de la
    // semana, o backlog real (su semana ya pasó). Lo que cae entre la
    // semana en curso y la semana auditada todavía no vence y se omite.
    const dueByWeekEnd = expected <= weekEnd;
    const scheduledOrVencido = expected >= weekStart || expected < currentWeekStart;
    const inMeta = dueByWeekEnd && scheduledOrVencido && (!done || done >= weekStart);
    const advanced = expected > weekEnd && !!done && done >= weekStart && done <= weekEnd;
    if (!inMeta && !advanced) return;

    const person = item.member || "Sin asignar";
    const stages = byPerson.get(person) || new Map();
    const bucket = stages.get(category(item)) || { meta: [], advanced: [] };
    (inMeta ? bucket.meta : bucket.advanced).push({ item, expected, done });
    stages.set(category(item), bucket);
    byPerson.set(person, stages);
  });

  const inWeek = (d: string | null) => !!d && d >= weekStart && d <= weekEnd;

  // Un colaborador = una lista; el tipo va como columna.
  const people = [...byPerson.entries()]
    .sort((a, b) =>
      a[0] === "Sin asignar" ? 1 : b[0] === "Sin asignar" ? -1 : a[0].localeCompare(b[0])
    )
    .map(([name, stages]) => {
      const meta = [...stages.values()].flatMap((s) => s.meta);
      const advancedRows = [...stages.values()].flatMap((s) => s.advanced);
      const delivered = meta.filter((r) => inWeek(r.done)).length;
      return {
        name,
        meta: meta.length,
        delivered,
        backlog: meta.filter((r) => r.expected < weekStart).length,
        scheduled: meta.filter((r) => r.expected >= weekStart).length,
        advanced: advancedRows,
        productivity: meta.length ? (delivered / meta.length) * 100 : null,
        rows: [...meta].sort(
          (a, b) =>
            a.expected.localeCompare(b.expected) ||
            CATEGORIES.indexOf(category(a.item)) - CATEGORIES.indexOf(category(b.item))
        ),
      };
    });

  const meta = people.reduce((t, p) => t + p.meta, 0);
  const delivered = people.reduce((t, p) => t + p.delivered, 0);
  const advanced = people.reduce((t, p) => t + p.advanced.length, 0);
  const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}%`);

  return (
    <>
      <section className="accountabilityWeekCard">
        <div className="accountabilityWeekInfo">
          <div className="accountabilityPeriodToggle" role="tablist" aria-label="Periodo">
            {([false, true] as const).map((m) => (
              <button
                key={String(m)}
                type="button"
                role="tab"
                aria-selected={porMes === m}
                className={porMes === m ? "active" : ""}
                onClick={() => {
                  if (m && !porMes) setMes(weekSel.slice(0, 7));
                  setPorMes(m);
                }}
              >
                {m ? "Mes" : "Semana"}
              </button>
            ))}
          </div>
          <p className="eyebrow">{porMes ? "MES AUDITADO" : "SEMANA AUDITADA"}</p>
          <h2>
            {porMes ? `${MONTHS[Number(mes.slice(5)) - 1]} ${mes.slice(0, 4)}` : `Semana ${isoWeek(parse(weekStart))}`}
            {(porMes ? mes === thisMonth : weekStart === lastWeek) && (
              <span className="accountabilityRunningTag"> · en curso</span>
            )}
          </h2>
          <span>
            {fmt(weekStart)} – {fmt(weekEnd)}
          </span>
        </div>

        {porMes ? (
          <div className="accountabilityWeekControls">
            <button type="button" className="accountabilityArrowButton" onClick={() => moverMes(-1)} title="Mes anterior">
              ‹
            </button>
            <label className="accountabilityDateFilter">
              <span>IR A MES</span>
              <input
                type="month"
                value={mes}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setMes(e.target.value);
                }}
              />
            </label>
            <button
              type="button"
              className="accountabilityArrowButton"
              onClick={() => moverMes(1)}
              title="Mes siguiente"
            >
              ›
            </button>
          </div>
        ) : (
        <div className="accountabilityWeekControls">
          <button
            type="button"
            className="accountabilityArrowButton"
            onClick={() => setWeekStart(iso(addDays(parse(weekSel), -7)))}
            title="Semana anterior"
          >
            ‹
          </button>
          <label className="accountabilityDateFilter">
            <span>IR A SEMANA</span>
            <input
              type="date"
              value={weekSel}
              onChange={(e) => {
                if (!e.target.value) return;
                setWeekStart(iso(mondayOf(parse(e.target.value))));
              }}
            />
          </label>
          <button
            type="button"
            className="accountabilityArrowButton"
            onClick={() => setWeekStart(iso(addDays(parse(weekSel), 7)))}
            title="Semana siguiente"
          >
            ›
          </button>
        </div>
        )}

        <div className="accountabilityGlobalSummary">
          <div>
            <span>META</span>
            <strong>{meta}</strong>
          </div>
          <div>
            <span>ENTREGAS</span>
            <strong>{delivered}</strong>
          </div>
          <div>
            <span>ADELANTADAS</span>
            <strong>{advanced}</strong>
          </div>
          <div className="accountabilityProductivitySummary">
            <span>PRODUCTIVIDAD</span>
            <strong>{pct(meta ? (delivered / meta) * 100 : null)}</strong>
          </div>
        </div>
      </section>

      <div className="accountabilityCollaborators">
        {people.map((person) => (
          <section className="accountabilityPersonCard" key={person.name}>
            <div className="accountabilityPersonHeader">
              <div className="accountabilityPersonAvatar">{person.name.charAt(0).toUpperCase()}</div>
              <div>
                <p className="eyebrow">COLABORADOR</p>
                <h2>{person.name}</h2>
              </div>
            </div>

            <div className="accountabilityStages">
              <article className="accountabilityStageCard">
                <div className="accountabilityStageTop">
                  <div>
                    <p className="eyebrow">KPI</p>
                    <h3>Entregas GMC</h3>
                  </div>
                  <div className="accountabilityMetrics">
                    <div>
                      <span>META</span>
                      <strong>{person.meta}</strong>
                      <small>
                        {person.backlog} backlog + {person.scheduled} {periodo}
                      </small>
                    </div>
                    <div>
                      <span>ENTREGAS</span>
                      <strong>{person.delivered}</strong>
                      <small>de la meta</small>
                    </div>
                    <div className="accountabilityProductivityMetric">
                      <span>% PRODUCTIVIDAD</span>
                      <strong>{pct(person.productivity)}</strong>
                      <small>entregas ÷ meta</small>
                    </div>
                    {person.advanced.length > 0 && (
                      <div
                        className="accountabilityAdvancedMetric"
                        title={person.advanced
                          .map((r) => `${r.item.cliente} · ${category(r.item)} · ${fmt(r.done)}`)
                          .join("\n")}
                      >
                        <span>ADELANTADAS</span>
                        <strong>{person.advanced.length}</strong>
                        <small>fuera de la meta</small>
                      </div>
                    )}
                  </div>
                </div>

                <div className="accountabilityTableWrap">
                  <div className="accountabilityTableHeader gmAccountRow">
                    <div>CLIENTE</div>
                    <div>TIPO</div>
                    <div>FECHA ESPERADA</div>
                    <div>FECHA DE ENTREGA</div>
                  </div>
                  {person.rows.map((r) => {
                    const ok = inWeek(r.done);
                    return (
                      <div
                        className={`accountabilityTableRow gmAccountRow ${ok ? "accountabilityDeliveredRow" : "accountabilityPendingRow"}`}
                        key={r.item.key}
                      >
                        <div className="accountabilityClientCell">
                          <strong>{r.item.cliente}</strong>
                          {r.expected < weekStart && <span className="accountabilityBacklogTag">BACKLOG</span>}
                        </div>
                        <div>{category(r.item)}</div>
                        <div>{fmt(r.expected)}</div>
                        <div className={ok ? "accountabilityDoneDate" : "accountabilityMissingDate"}>
                          {r.item.done ? fmt(r.item.done) : r.done ? "Ready" : "—"}
                        </div>
                      </div>
                    );
                  })}
                  {!person.rows.length && (
                    <div className="accountabilityNoRows">
                      Solo tiene entregas adelantadas {porMes ? "este mes" : "esta semana"}.
                    </div>
                  )}
                </div>
              </article>
            </div>
          </section>
        ))}

        {!people.length && (
          <div className="emptyState accountabilityEmptyState">
            No hay metas ni entregas para {porMes ? "el mes seleccionado" : "la semana seleccionada"}.
          </div>
        )}
      </div>
    </>
  );
}
