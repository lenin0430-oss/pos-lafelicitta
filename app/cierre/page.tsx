'use client'
// Caja por turnos. Un turno empieza al abrirlo y termina SOLO al confirmar «Cerrar turno» (puede pasar de medianoche).
// Pasos: 1 abrir con fondo contado → 2 registrar cobros/gastos (otras pantallas) y retiros aquí → 3 contar y comprobar → 4 confirmar.
// El navegador solo manda lo contado; el servidor recalcula esperado y diferencia con lo guardado.
import { useCallback, useEffect, useRef, useState } from 'react'
import Nav from '@/components/Nav'
import AuthGuard from '@/components/AuthGuard'
import { esProvisional, agruparBloqueos, etiquetaBloqueo, etiquetaFolio, RUTA_BLOQUEO, type Bloqueo } from '@/lib/turnosVista'

type Medios = { efectivo: number; debito: number; credito: number; transferencia: number; qr: number; por_conciliar: number }
type Resumen = {
  turno: { id: string; numero?: number | null; estado: string; fecha_apertura: string; apertura_at: string; cierre_at: string | null; cajero: string; horas_abiertas: number }
  fondo: number; cobros: Medios & { cortesia: number }; gastos_caja: number; gastos_otros_medios: number; retiros: number
  propinas_registradas: number; esperado: Medios
  pendientes: { cobros_por_conciliar: number; monto_por_conciliar: number; ventas_sin_cobrar: number }
  bloqueos?: Bloqueo[]
  numero_cierre?: number | null
}
const provisional = esProvisional
const abierto_ = (r: any) => Boolean(r?.abierto && r?.resumen)
type Cobro = { id: string; medio?: string; monto: number; proveedor: string; hora: string; comanda: number | null; mesa: string | null; mesero: string | null; referencia: string | null }
type Cierre = { id: string; numero_cierre?: number | null; resumen: Resumen | null; fecha_apertura: string; apertura_at: string; cierre_at: string; con_pendientes: boolean; notas: string | null; medios: { medio: string; esperado: number; contado: number | null; diferencia: number | null }[] }
type Arqueo = { id: string; estado: 'pendiente' | 'devuelto' | 'aprobado'; contado: Record<string, number>; resumen?: Resumen; notas: string | null; presentado_por: string; presentado_at: string; motivo_devolucion: string | null }

const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-CL')
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' })
const dia = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'America/Santiago' })
const NOMBRE: Record<string, string> = { efectivo: 'Efectivo', debito: 'Débito', credito: 'Crédito', transferencia: 'Transferencia', qr: 'QR', por_conciliar: 'Point por confirmar' }
const ELECTRONICOS = ['debito', 'credito', 'transferencia', 'qr'] as const
const num = (v: string) => (v.trim() === '' ? null : Math.max(0, Math.round(Number(v.replace(/\D/g, '')) || 0)))

async function api(metodo: 'GET' | 'POST', cuerpo?: unknown, q = '') {
  const r = await fetch('/api/turno' + q, { method: metodo, headers: cuerpo ? { 'Content-Type': 'application/json' } : undefined, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  return { status: r.status, ...(await r.json().catch(() => ({ ok: false, error: 'Respuesta inválida' }))) } as any
}

export default function CierrePage() {
  const [res, setRes] = useState<Resumen | null>(null)
  const [abierto, setAbierto] = useState(false)
  const [porConc, setPorConc] = useState<Cobro[]>([])
  const [confirmados, setConfirmados] = useState<Cobro[]>([])
  const [cargando, setCargando] = useState(true)
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null)
  const [fondo, setFondo] = useState('')
  const [claveAbrir, setClaveAbrir] = useState('') // misma clave en cada reintento/doble clic de la misma apertura
  const [ret, setRet] = useState({ monto: '', motivo: '', para: '' })
  const [cont, setCont] = useState<Record<string, string>>({})
  const [notas, setNotas] = useState('')
  const [confirmando, setConfirmando] = useState(false)
  const [clave, setClave] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [cerrado, setCerrado] = useState<any>(null)
  // Ticket a imprimir: SIEMPRE las cifras guardadas del cierre (instantánea), nunca un recálculo.
  const [ticket, setTicket] = useState<{ resumen: Resumen; contados: Record<string, number>; conPendientes: boolean; reimpresion: boolean; auto: boolean } | null>(null)
  const [aviso, setAviso] = useState<{ ok: boolean; msg?: string } | null>(null)
  const [hist, setHist] = useState<Cierre[]>([])
  // 'admin' aquí = quien puede cerrar (dueño o encargado); el servidor vuelve a comprobarlo.
  const [rol, setRol] = useState<'admin' | 'garzon'>('garzon')
  const [arqueo, setArqueo] = useState<Arqueo | null>(null)
  const [motivoDevolucion, setMotivoDevolucion] = useState('')
  // Consumos de trabajadores sin descontar (migración 12): no mueven la caja, pero hay que descontarlos del pago de hoy.
  const [consumos, setConsumos] = useState<{ cantidad: number; total: number; trabajadores: { trabajador: string; total: number; cantidad: number }[] }>({ cantidad: 0, total: 0, trabajadores: [] })

  const visto = useRef<string>('')   // resumen que la cajera tiene en pantalla (para detectar cambios de otro equipo)
  const cargar = useCallback(async () => {
    const r = await api('GET')
    if (r.ok) {
      setRol(r.rol === 'admin' || r.rol === 'encargado' ? 'admin' : 'garzon'); setArqueo(r.arqueo ?? null)
      const firma = abierto_(r) && r.resumen.esperado ? JSON.stringify(r.resumen.esperado) : ''
      if (visto.current && firma && visto.current !== firma) { setConfirmando(false); setMsg({ t: 'Entraron cobros o gastos nuevos en este turno. Revisa las cifras actualizadas antes de cerrar.', ok: false }) }
      visto.current = firma
      setRes(r.resumen ?? null); setAbierto(Boolean(r.abierto)); setPorConc(r.por_conciliar ?? []); setConfirmados(r.point_confirmados ?? [])
    } else setMsg({ t: r.error ?? 'No se pudo leer el turno', ok: false })
    if (r.ok && (r.rol === 'admin' || r.rol === 'encargado')) {
      const h = await api('GET', undefined, '?historial=1')
      if (h.ok) setHist(h.cierres)
    } else setHist([])
    try {   // si la lectura falla no bloquea el cierre: solo no se muestra el aviso
      const c = await fetch('/api/consumo-personal', { credentials: 'same-origin', cache: 'no-store' })
      const cj = await c.json().catch(() => null)
      if (c.ok && cj?.ok) setConsumos({ cantidad: cj.cantidad ?? 0, total: cj.total ?? 0, trabajadores: cj.trabajadores ?? [] })
    } catch { /* sin aviso */ }
    setCargando(false)
  }, [])
  useEffect(() => {
    cargar()
    const t = setInterval(() => { if (document.visibilityState === 'visible') cargar() }, 15000)   // otros equipos pueden cobrar o gastar
    const f = () => cargar()
    window.addEventListener('focus', f)
    return () => { clearInterval(t); window.removeEventListener('focus', f) }
  }, [cargar])
  useEffect(() => { setClaveAbrir(crypto.randomUUID()) }, [])
  useEffect(() => { setClave(crypto.randomUUID()) }, [res?.turno.id]) // misma clave en cada reintento del mismo cierre
  useEffect(() => { if (arqueo?.estado === 'devuelto') setClave(crypto.randomUUID()) }, [arqueo?.id, arqueo?.estado])

  async function accion(cuerpo: Record<string, unknown>, okMsg: string) {
    setOcupado(true); setMsg(null)
    const r = await api('POST', cuerpo)
    setOcupado(false)
    if (r.ok) { setMsg({ t: okMsg, ok: true }); visto.current = ''; await cargar() } else setMsg({ t: r.error ?? 'No se pudo completar', ok: false })
    return r
  }

  const efEsp = res?.esperado?.efectivo ?? 0
  const efCont = num(cont.efectivo ?? '')
  const diff = efCont === null ? null : efCont - efEsp
  const bloqueos = res?.bloqueos ?? []
  const faltaMedio = rol === 'admin' && res?.esperado ? ELECTRONICOS.filter(m => res.esperado[m] > 0 && num(cont[m] ?? '') === null) : []

  async function presentarArqueo() {
    if (!res || efCont === null) return
    const contados: Record<string, number> = { efectivo: efCont }
    for (const m of ELECTRONICOS) { const v = num(cont[m] ?? ''); if (v !== null) contados[m] = v }
    const r = await accion({ accion: 'presentar_arqueo', turno_id: res.turno.id, contados, notas, clave, ...(rol === 'admin' ? { esperado_visto: res.esperado } : {}) }, 'Arqueo guardado y pendiente de aprobación del dueño. El turno aún no está cerrado.')
    if (r.ok) { setConfirmando(false); setCont({}); setNotas('') }
  }

  async function cerrar() {
    if (!res || rol !== 'admin' || arqueo?.estado !== 'pendiente') return
    const contados = arqueo.contado
    if (consumos.cantidad > 0 && !confirm(`Hay ${fmt(consumos.total)} en consumos de trabajadores SIN descontar (${consumos.trabajadores.map(t => t.trabajador).join(', ')}).\n¿Cerrar el turno igual? Quedarán pendientes para el próximo día.`)) return
    setOcupado(true)
    const r = await api('POST', { accion: 'cerrar', turno_id: res.turno.id, arqueo_id: arqueo.id })
    setOcupado(false)
    if (!r.ok) {
      if (r.codigo === 'resumen_cambio' && r.resumen) { setRes(r.resumen); visto.current = JSON.stringify(r.resumen.esperado) }
      // Bloqueado por el servidor (comandas, cobros o Point pendientes): se muestra la lista que devolvió la base, no se cierra nada.
      if (r.codigo === 'bloqueado' && Array.isArray(r.bloqueos)) setRes(prev => prev ? { ...prev, bloqueos: r.bloqueos } : prev)
      setMsg({ t: r.error ?? 'No se pudo cerrar', ok: false }); setConfirmando(false); return
    }
    setCerrado(r); setTicket({ resumen: r.resumen, contados, conPendientes: Boolean(r.con_pendientes), reimpresion: false, auto: false }); setAviso(null); setConfirmando(false); setCont({}); setNotas(''); await cargar()
    // Aviso al dueño: va DESPUÉS de guardar el cierre; si falla, el cierre sigue guardado y se dice claramente que NO se envió.
    // Con Point por confirmar no se envía (la diferencia es provisional y el mensaje actual la presentaría como definitiva).
    const x = r.resumen
    if (provisional(x)) { setAviso({ ok: false, msg: 'no se envió: hay Point por confirmar y la diferencia es provisional' }); return }
    try {
      const w = await fetch('/api/cierre-whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        cajero: x.turno.cajero, fecha: new Date(x.turno.apertura_at).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' }),
        hora_apertura: hora(x.turno.apertura_at), hora_cierre: hora(x.turno.cierre_at as string),
        ventas_total: Object.values(x.cobros as Record<string, number>).reduce((a, b) => a + b, 0) - x.cobros.cortesia,
        ventas_efectivo: x.cobros.efectivo, ventas_debito: x.cobros.debito + x.cobros.credito, ventas_qr: x.cobros.qr, ventas_transferencia: x.cobros.transferencia,
        efectivo_fisico: contados.efectivo, efectivo_esperado: x.esperado.efectivo, diferencia: contados.efectivo - x.esperado.efectivo,
        fondo_inicial: x.fondo, gastos_caja: x.gastos_caja }) })
      const j = await w.json().catch(() => null)
      setAviso(w.ok && j?.ok !== false ? { ok: true } : { ok: false, msg: j?.error ?? `error ${w.status}` })
    } catch { setAviso({ ok: false, msg: 'sin conexión' }) }
  }

  function reimprimir(c: Cierre) {
    if (!c.resumen) return
    const contados: Record<string, number> = {}
    for (const m of c.medios) if (m.contado !== null) contados[m.medio] = m.contado
    setTicket({ resumen: { ...c.resumen, numero_cierre: c.resumen.numero_cierre ?? c.numero_cierre ?? null }, contados, conPendientes: c.con_pendientes, reimpresion: true, auto: true })
  }
  useEffect(() => { if (ticket?.auto) { setTicket({ ...ticket, auto: false }); setTimeout(() => window.print(), 150) } }, [ticket])

  const card: React.CSSProperties = { background: 'var(--card, #fff)', border: '1px solid var(--border, #ddd)', borderRadius: 12, padding: 16, marginBottom: 14 }
  const inp: React.CSSProperties = { padding: 10, fontSize: 18, borderRadius: 8, border: '1px solid var(--border, #bbb)', width: '100%', boxSizing: 'border-box' }
  const btn = (principal = true): React.CSSProperties => ({ padding: '12px 18px', fontSize: 16, fontWeight: 700, borderRadius: 10, border: principal ? 'none' : '1px solid var(--border, #bbb)', background: principal ? 'var(--gold, #c8962a)' : 'transparent', color: principal ? '#000' : 'inherit', cursor: ocupado ? 'wait' : 'pointer' })

  return (
    <AuthGuard>
      <>
        {/* Ticket 58 mm: solo se ve al imprimir (globals.css) */}
        <div id="cierre-print" style={{ display: 'none' }}>
          {ticket && (() => {
            const x = ticket.resumen; const cont = ticket.contados; const prov = provisional(x)
            return (<>
              <div className="t-logo">CIERRE DE TURNO</div>
              {ticket.reimpresion && <div className="t-sub">REIMPRESIÓN · cifras del cierre original</div>}
              <hr className="t-divider" />
              <div className="t-meta">
                {x.numero_cierre != null && <span><b>{etiquetaFolio('Cierre', x.numero_cierre)}</b></span>}
                {x.turno.numero != null && <span>{etiquetaFolio('Turno', x.turno.numero)}</span>}
                <span>Turno del {dia(x.turno.apertura_at)}</span>
                <span>Abierto: {hora(x.turno.apertura_at)}</span>
                <span>Cerrado: {hora(x.turno.cierre_at as string)}</span>
                <span>Cajero: {x.turno.cajero}</span>
              </div>
              <hr className="t-divider" />
              <div className="t-meta">
                <span>Fondo inicial: {fmt(x.fondo)}</span>
                {(['efectivo', 'debito', 'credito', 'transferencia', 'qr', 'por_conciliar'] as const).filter(m => x.cobros[m] > 0).map(m => <span key={m}>{NOMBRE[m]}: {fmt(x.cobros[m])}</span>)}
                <span>Gastos de caja: -{fmt(x.gastos_caja)}</span>
                <span>Retiros: -{fmt(x.retiros)}</span>
              </div>
              <hr className="t-divider" />
              <div className="t-meta">
                {(Object.keys(x.esperado) as (keyof Medios)[]).filter(m => x.esperado[m] !== 0 || cont[m] !== undefined).map(m => (
                  <span key={m}>{NOMBRE[m]}: esperado {fmt(x.esperado[m])} / contado {cont[m] === undefined ? 'sin comprobar' : fmt(cont[m])}{cont[m] !== undefined && cont[m] !== x.esperado[m] ? ` / dif.${m === 'efectivo' && prov ? ' PROVISIONAL' : ''} ${cont[m] - x.esperado[m] > 0 ? '+' : '-'}${fmt(Math.abs(cont[m] - x.esperado[m]))}` : ''}</span>))}
                {prov && <span><strong>DIFERENCIA PROVISIONAL: hay Point por confirmar</strong></span>}
                {ticket.conPendientes && <span><strong>CON PENDIENTES</strong></span>}
              </div>
              <hr className="t-divider" />
              <div className="t-footer">Firma: _______________</div>
            </>)
          })()}
        </div>
        <div className="no-print">
        <Nav active="/cierre" />
        <main style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
          <h1 style={{ fontSize: 24, marginBottom: 12 }}>Caja y turno</h1>
          {msg && <div role="status" style={{ ...card, borderColor: msg.ok ? 'var(--green, #2a9d5c)' : 'var(--red, #d33)' }}>{msg.t}</div>}
          {cargando && <p>Cargando…</p>}

          {!cargando && !abierto && (
            <section style={card} aria-label="Abrir turno">
              <h2 style={{ fontSize: 18 }}>1 · Abrir turno</h2>
              <p style={{ opacity: .8 }}>Cuenta el efectivo que hay en la caja ahora. El turno continúa después de medianoche. La cajera presenta el arqueo y el dueño confirma el cierre.</p>
              <input style={inp} inputMode="numeric" placeholder="Fondo contado (ej. 20000)" value={fondo} onChange={e => setFondo(e.target.value)} aria-label="Fondo contado" />
              <div style={{ marginTop: 12 }}><button style={btn()} disabled={ocupado || num(fondo) === null} onClick={() => accion({ accion: 'abrir', fondo: num(fondo), clave: claveAbrir }, 'Turno abierto').then(r => { if (r.ok) { setFondo(''); setClaveAbrir(crypto.randomUUID()) } })}>Abrir turno</button></div>
            </section>
          )}

          {!cargando && abierto && res && (<>
            <section style={card} aria-label="Turno abierto">
              <div style={{ fontSize: 13, opacity: .75 }}>TURNO ABIERTO</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{etiquetaFolio('Turno', res.turno.numero)}{res.turno.numero != null ? ' · ' : ''}Turno del {dia(res.turno.apertura_at)}</div>
              <div>Abierto a las {hora(res.turno.apertura_at)} · lleva {res.turno.horas_abiertas.toFixed(1)} h{rol === 'admin' && ` · fondo ${fmt(res.fondo)}`}</div>
              <div style={{ fontSize: 13, opacity: .75, marginTop: 4 }}>Todo lo que se cobre, gaste o retire queda en este turno hasta «Cerrar turno». A las 00:00 no cambia nada.</div>
              {res.turno.horas_abiertas > 16 && <div style={{ color: 'var(--red, #d33)', marginTop: 6 }}>Este turno lleva más de 16 horas abierto: revisa si olvidaste cerrarlo.</div>}
            </section>

            {rol === 'admin' && <section style={card} aria-label="Resumen del turno">
              <h2 style={{ fontSize: 18 }}>2 · Lo registrado</h2>
              {(['efectivo', 'debito', 'credito', 'transferencia', 'qr', 'por_conciliar'] as const).map(m => (
                <div key={m} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}><span>{NOMBRE[m]}</span><b>{fmt(res.cobros[m])}</b></div>))}
              <hr />
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Gastos que salieron de la caja</span><b>−{fmt(res.gastos_caja)}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Retiros</span><b>−{fmt(res.retiros)}</b></div>
              {res.gastos_otros_medios > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', opacity: .7 }}><span>Gastos pagados fuera de la caja (no restan)</span><b>{fmt(res.gastos_otros_medios)}</b></div>}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, marginTop: 6 }}><span>Efectivo que debería haber</span><b>{fmt(efEsp)}</b></div>
            </section>}

            {bloqueos.length > 0 && (
              <section style={{ ...card, borderColor: 'var(--red, #d33)' }} aria-label="Pendientes que impiden cerrar">
                <h2 style={{ fontSize: 18 }}>No se puede cerrar todavía ({bloqueos.length})</h2>
                <p style={{ opacity: .8 }}>Resuelve cada punto. Nada se cancela, entrega ni cobra automáticamente.</p>
                {agruparBloqueos(bloqueos).map(g => (
                  <div key={g.tipo} style={{ marginTop: 8 }}>
                    <b>{g.titulo} ({g.items.length})</b>
                    {g.items.map((x, i) => (
                      <div key={x.venta_id + x.tipo + i} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '4px 0' }}>
                        <span style={{ flex: 1, minWidth: 220 }}>{etiquetaBloqueo(x)}</span>
                        <a href={RUTA_BLOQUEO[x.ir].href} style={{ fontWeight: 700 }}>{RUTA_BLOQUEO[x.ir].texto}</a>
                      </div>))}
                  </div>))}
              </section>
            )}

            {consumos.cantidad > 0 && (
              <section style={{ ...card, borderColor: 'var(--red, #d33)' }} aria-label="Consumos de trabajadores por descontar">
                <h2 style={{ fontSize: 18 }}>🔴 Descontar a trabajadores ({fmt(consumos.total)})</h2>
                <p style={{ opacity: .8 }}>No afectan la caja, pero se descuentan de su pago de hoy. No lo dejes para mañana sin querer.</p>
                {consumos.trabajadores.map(t => (
                  <div key={t.trabajador} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}><span>{t.trabajador} · {t.cantidad} {t.cantidad === 1 ? 'consumo' : 'consumos'}</span><b>{fmt(t.total)}</b></div>))}
                <a href="/consumos" style={{ display: 'inline-block', marginTop: 8, fontWeight: 700 }}>Descontar y entregar comprobante →</a>
              </section>
            )}

            {porConc.length > 0 && (
              <section id="por-confirmar" style={card} aria-label="Cobros Point por confirmar">
                <h2 style={{ fontSize: 18 }}>Cobros Point por confirmar</h2>
                <p style={{ opacity: .8 }}>Point no informó con qué pagó el cliente. Mira el comprobante y elige el medio; no se asume.</p>
                {porConc.map(c => (
                  <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0' }}>
                    <b style={{ minWidth: 80 }}>{fmt(c.monto)}</b>
                    <span style={{ fontSize: 13, opacity: .8, flexBasis: '100%' }}>Comanda {c.comanda ? `#${c.comanda}` : '—'}{c.mesa ? ` · mesa ${c.mesa}` : ''} · {hora(c.hora)}{c.mesero ? ` · ${c.mesero}` : ''}{c.referencia ? ` · ref …${c.referencia}` : ''}</span>
                    {(['efectivo', 'debito', 'credito', 'qr'] as const).map(m => <button key={m} style={btn(false)} disabled={ocupado} onClick={() => accion({ accion: 'conciliar', turno_id: res.turno.id, cobro_id: c.id, medio: m }, 'Cobro confirmado')}>{NOMBRE[m]}</button>)}
                  </div>))}
              </section>
            )}

            {confirmados.length > 0 && (
              <section style={card} aria-label="Point confirmados">
                <h2 style={{ fontSize: 18 }}>Point ya confirmados</h2>
                <p style={{ opacity: .8 }}>Si te equivocaste de medio, corrígelo aquí mientras el turno siga abierto (queda registrado).</p>
                {confirmados.map(c => (
                  <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0' }}>
                    <b style={{ minWidth: 80 }}>{fmt(c.monto)}</b>
                    <span style={{ fontSize: 13, opacity: .8, flexBasis: '100%' }}>Comanda {c.comanda ? `#${c.comanda}` : '—'}{c.mesa ? ` · mesa ${c.mesa}` : ''} · {hora(c.hora)} · ahora: {NOMBRE[c.medio ?? ''] ?? c.medio}{c.referencia ? ` · ref …${c.referencia}` : ''}</span>
                    {(['efectivo', 'debito', 'credito', 'qr'] as const).filter(m => m !== c.medio).map(m => <button key={m} style={btn(false)} disabled={ocupado} onClick={() => accion({ accion: 'conciliar', turno_id: res.turno.id, cobro_id: c.id, medio: m }, `Cobro cambiado a ${NOMBRE[m]}`)}>Cambiar a {NOMBRE[m]}</button>)}
                  </div>))}
              </section>
            )}

            <section style={card} aria-label="Registrar retiro">
              <h2 style={{ fontSize: 18 }}>Retiro de efectivo</h2>
              <p style={{ opacity: .8 }}>Efectivo que sale de la caja y no es un gasto (por ejemplo, entrega al dueño). Los gastos se registran en «Gastos».</p>
              <div style={{ display: 'grid', gap: 8 }}>
                <input style={inp} inputMode="numeric" placeholder="Monto" value={ret.monto} onChange={e => setRet({ ...ret, monto: e.target.value })} aria-label="Monto del retiro" />
                <input style={inp} placeholder="Motivo" value={ret.motivo} onChange={e => setRet({ ...ret, motivo: e.target.value })} aria-label="Motivo del retiro" />
                <input style={inp} placeholder="Entregado a (opcional)" value={ret.para} onChange={e => setRet({ ...ret, para: e.target.value })} aria-label="Entregado a" />
                <div><button style={btn(false)} disabled={ocupado || !num(ret.monto) || !ret.motivo.trim()} onClick={() => accion({ accion: 'retiro', turno_id: res.turno.id, monto: num(ret.monto), motivo: ret.motivo, entregado_a: ret.para }, 'Retiro registrado').then(r => r.ok && setRet({ monto: '', motivo: '', para: '' }))}>Registrar retiro</button></div>
              </div>
            </section>

            {arqueo?.estado === 'devuelto' && <section style={card} role="status"><h2>Volver a contar</h2><p>El dueño devolvió el arqueo: {arqueo.motivo_devolucion}</p><p>El registro anterior se conserva. Cuenta de nuevo y presenta otro arqueo.</p></section>}
            {arqueo?.estado === 'pendiente' && (
              <section style={card} aria-label="Arqueo pendiente de aprobación">
                <h2 style={{ fontSize: 18 }}>Arqueo pendiente de aprobación del dueño</h2>
                <p>Presentado por {arqueo.presentado_por} a las {hora(arqueo.presentado_at)}. El turno sigue abierto hasta que el dueño lo confirme.</p>
                {(['efectivo', ...ELECTRONICOS] as const).map(m => <div key={m} style={{ marginBottom: 8 }}><b>{NOMBRE[m]}</b>: declarado {arqueo.contado[m] === undefined ? 'sin comprobar' : fmt(arqueo.contado[m])}{rol === 'admin' && arqueo.resumen && <> · esperado al presentar {fmt(arqueo.resumen.esperado[m])}{arqueo.contado[m] !== undefined && ` · diferencia ${fmt(arqueo.contado[m] - arqueo.resumen.esperado[m])}`}</>}</div>)}
                {arqueo.notas && <p>Notas: {arqueo.notas}</p>}
                <p>No modifiques este registro. Si entra algún movimiento nuevo, el dueño deberá devolverlo para repetir el conteo.</p>
                {rol === 'admin' ? <>
                  <button style={btn()} disabled={ocupado || bloqueos.length > 0} onClick={() => setConfirmando(true)}>Revisar y confirmar cierre</button>
                  {confirmando && <div role="alertdialog" aria-label="Aprobar arqueo y cerrar"><p>¿Apruebas los importes declarados y cierras este turno? Se conservarán quién contó y quién aprobó.</p><button style={btn()} disabled={ocupado} onClick={cerrar}>Sí, aprobar y cerrar turno</button>{' '}<button style={btn(false)} disabled={ocupado} onClick={() => setConfirmando(false)}>Volver</button></div>}
                  <label style={{ display: 'block', marginTop: 16 }}>Motivo para devolver a la cajera<input style={inp} value={motivoDevolucion} onChange={e => setMotivoDevolucion(e.target.value)} maxLength={500} /></label>
                  <button style={{ ...btn(false), marginTop: 8 }} disabled={ocupado || !motivoDevolucion.trim()} onClick={() => accion({ accion: 'devolver_arqueo', turno_id: res.turno.id, arqueo_id: arqueo.id, motivo: motivoDevolucion }, 'Arqueo devuelto: la cajera debe contar nuevamente').then(r => { if (r.ok) { setMotivoDevolucion(''); setConfirmando(false) } })}>Devolver para volver a contar</button>
                </> : <p><b>Solo el dueño puede confirmar el cierre.</b> Avísale que el arqueo ya está disponible en su cuenta. No se envía WhatsApp automáticamente.</p>}
              </section>
            )}
            {arqueo?.estado !== 'pendiente' && <section style={card} aria-label="Presentar arqueo">
              <h2 style={{ fontSize: 18 }}>3 · Contar y comprobar</h2>
              {rol !== 'admin' && <p>Cuenta los billetes y monedas sin calcular cuánto debería haber. El dueño compara tu declaración con el sistema. Una vez enviada, no puedes cambiarla sin que él la devuelva.</p>}
              <label>Efectivo contado (obligatorio)
                <input style={inp} inputMode="numeric" value={cont.efectivo ?? ''} onChange={e => setCont({ ...cont, efectivo: e.target.value })} aria-label="Efectivo contado" /></label>
              {rol === 'admin' && diff !== null && (provisional(res)
                ? <p style={{ fontSize: 16, color: 'var(--gold, #c8962a)' }}><b>Diferencia PROVISIONAL: {diff > 0 ? '+' : diff < 0 ? '−' : ''}{fmt(Math.abs(diff))}</b> (esperado {fmt(efEsp)}). Hay {fmt(res.esperado.por_conciliar)} de Point por confirmar; si alguno fue efectivo, el esperado cambia. Confírmalos antes de cerrar para tener la diferencia definitiva.</p>
                : <p style={{ fontSize: 18, color: diff === 0 ? 'var(--green, #2a9d5c)' : 'var(--red, #d33)' }}>Esperado {fmt(efEsp)} · {diff === 0 ? 'cuadra' : diff > 0 ? `sobran ${fmt(diff)}` : `faltan ${fmt(-diff)}`}</p>)}
              {ELECTRONICOS.filter(m => rol !== 'admin' || res.esperado[m] > 0).map(m => (
                <label key={m} style={{ display: 'block', marginTop: 8 }}>{NOMBRE[m]} {m === 'transferencia' ? 'comprobada' : 'comprobado'}{rol === 'admin' && ` (esperado ${fmt(res.esperado[m])})`}
                  <input style={inp} inputMode="numeric" value={cont[m] ?? ''} onChange={e => setCont({ ...cont, [m]: e.target.value })} aria-label={`${NOMBRE[m]} ${m === 'transferencia' ? 'comprobada' : 'comprobado'}`} /></label>))}
              <textarea style={{ ...inp, marginTop: 8, fontSize: 15 }} placeholder="Notas (opcional)" value={notas} onChange={e => setNotas(e.target.value)} aria-label="Notas" />
              <h2 style={{ fontSize: 18, marginTop: 12 }}>4 · Presentar al dueño</h2>
              {!confirmando
                ? <><button style={btn()} disabled={ocupado || efCont === null || bloqueos.length > 0} onClick={() => setConfirmando(true)}>Enviar arqueo para revisión</button>
                  {bloqueos.length > 0 && <p style={{ color: 'var(--red, #d33)', marginTop: 6 }}>Primero resuelve los {bloqueos.length} pendiente(s) de arriba.</p>}</>
                : <div role="alertdialog" aria-label="Confirmar cierre">
                    <p><b>¿Guardar este arqueo para que el dueño lo revise?</b> El turno no se cierra todavía.{faltaMedio.length > 0 && ` Sin comprobar: ${faltaMedio.map(m => NOMBRE[m]).join(', ')}.`}</p>
                    <button style={btn()} disabled={ocupado} onClick={presentarArqueo}>Sí, guardar y enviar a revisión</button>{' '}
                    <button style={btn(false)} disabled={ocupado} onClick={() => setConfirmando(false)}>Volver</button></div>}
            </section>}
          </>)}

          {cerrado?.ok && (
            <section style={{ ...card, borderColor: 'var(--green, #2a9d5c)' }} aria-label="Turno cerrado">
              <h2 style={{ fontSize: 18 }}>Turno cerrado{cerrado.numero_cierre != null ? ` · ${etiquetaFolio('Cierre', cerrado.numero_cierre)}` : ''}{cerrado.repetido ? ' (ya estaba cerrado)' : ''}</h2>
              <div>Abierto {hora(cerrado.resumen.turno.apertura_at)} · cerrado {hora(cerrado.resumen.turno.cierre_at)}{cerrado.con_pendientes ? ' · con pendientes' : ''}</div>
              {provisional(cerrado.resumen) && <div style={{ color: 'var(--gold, #c8962a)' }}>Diferencia de efectivo PROVISIONAL: hay Point por confirmar.</div>}
              {aviso && <div style={{ color: aviso.ok ? 'var(--green, #2a9d5c)' : 'var(--red, #d33)' }}>{aviso.ok ? 'Aviso al dueño: enviado.' : `Aviso al dueño: NO enviado (${aviso.msg}). El cierre sí quedó guardado; avísale tú.`}</div>}
              <button style={{ ...btn(false), marginTop: 8 }} onClick={() => window.print()}>Imprimir</button>
            </section>
          )}

          {hist.length > 0 && (
            <section style={card} aria-label="Historial de cierres">
              <h2 style={{ fontSize: 18 }}>Cierres anteriores</h2>
              {hist.map(c => (
                <details key={c.id} style={{ padding: '6px 0' }}>
                  <summary>{c.numero_cierre != null ? `${etiquetaFolio('Cierre', c.numero_cierre)} · ` : ''}Turno del {dia(c.apertura_at)} · {hora(c.apertura_at)}–{hora(c.cierre_at)}{c.con_pendientes ? ' · con pendientes' : ''}</summary>
                  {c.medios.filter(m => m.esperado !== 0 || m.contado !== null).map(m => (
                    <div key={m.medio} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}><span>{NOMBRE[m.medio] ?? m.medio}</span>
                      <span>esperado {fmt(m.esperado)} · contado {m.contado === null ? 'sin comprobar' : fmt(m.contado)}{m.diferencia !== null && m.diferencia !== 0 ? ` · dif.${m.medio === 'efectivo' && provisional(c.resumen) ? ' PROVISIONAL' : ''} ${m.diferencia > 0 ? '+' : '−'}${fmt(Math.abs(m.diferencia))}` : ''}</span></div>))}
                  {c.resumen && <button style={{ ...btn(false), marginTop: 6, padding: '8px 12px', fontSize: 14 }} onClick={() => reimprimir(c)}>Reimprimir cierre</button>}
                </details>))}
            </section>
          )}
        </main>
        </div>
      </>
    </AuthGuard>
  )
}
