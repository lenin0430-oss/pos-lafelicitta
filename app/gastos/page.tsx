'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { getEmpresaIdActual, getSesion, esAdmin, puedeGestionar } from '@/lib/auth'
import Nav from '@/components/Nav'
import AuthGuard from '@/components/AuthGuard'

type Gasto = {
  id: string
  categoria: string
  descripcion: string
  monto: number
  cajero: string
  apertura_id: string
  afecto_caja: boolean
  pagado_por?: string | null
  created_at: string
}

type Comprobante = {
  id: string
  gasto_id: string | null
  numero_operacion: string | null
  monto: number | null
  fecha_pago: string | null
  nota: string | null
  nombre_archivo: string | null
  tipo_mime: string | null
  subido_por: string | null
  created_at: string
  gasto?: { descripcion: string; monto: number; categoria: string; created_at: string } | null
}

const CATEGORIAS = ['Ingredientes / Insumos', 'Arriendo', 'Sueldos', 'Servicios', 'Varios']
const ADMIN_PIN = '0000'

export default function GastosPage() {
  const [categoria, setCategoria] = useState('Ingredientes / Insumos')
  const [descripcion, setDescripcion] = useState('')
  const [monto, setMonto] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [afectoCaja, setAfectoCaja] = useState(true)
  // Quién puso la plata: '' = la caja / el negocio; un nombre = un trabajador con su dinero (queda «por devolver»).
  const [pagadoPor, setPagadoPor] = useState('')
  const [pagoTrabajador, setPagoTrabajador] = useState(false)
  const [pendientes, setPendientes] = useState<{ persona: string; pendiente: number; gastos: number }[]>([])
  const [pagando, setPagando] = useState<string | null>(null)
  const [gastos, setGastos] = useState<Gasto[]>([])
  const [cargando, setCargando] = useState(true)
  const [mensaje, setMensaje] = useState<{txt: string, tipo: 'ok'|'err'} | null>(null)
  const [pinAdmin, setPinAdmin] = useState('')
  const [esperandoPin, setEsperandoPin] = useState(false)
  const [gastosPendiente, setGastoPendiente] = useState<{categoria: string, descripcion: string, monto: number} | null>(null)

  // Filtros
  const [filtroFecha, setFiltroFecha] = useState(new Date().toISOString().split('T')[0])
  const [filtroCategoria, setFiltroCategoria] = useState('todas')
  const [filtroCajero, setFiltroCajero] = useState('todos')

  // Comprobantes (admin o encargado): adjuntos por gasto, búsqueda y visor
  const [comps, setComps] = useState<Record<string, Comprobante[]>>({})
  const [archivoForm, setArchivoForm] = useState<File | null>(null)
  const [opForm, setOpForm] = useState('')
  const [adjuntarA, setAdjuntarA] = useState<Gasto | null>(null)
  const [adjArchivo, setAdjArchivo] = useState<File | null>(null)
  const [adjOp, setAdjOp] = useState('')
  const [adjMonto, setAdjMonto] = useState('')
  const [adjFecha, setAdjFecha] = useState('')
  const [subiendo, setSubiendo] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [resultados, setResultados] = useState<Comprobante[] | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [visor, setVisor] = useState<{ url: string; nombre: string; pdf: boolean; c: Comprobante } | null>(null)

  const sesion = getSesion()
  const isAdmin = esAdmin()          // solo el dueño borra
  const gestor = puedeGestionar()     // dueño o encargado: sin PIN y con comprobantes

  useEffect(() => { cargarGastos() }, [filtroFecha, filtroCategoria, filtroCajero])
  useEffect(() => { cargarPendientes() }, [])

  async function cargarPendientes() {
    try {
      const r = await fetch('/api/reembolsos', { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.ok) setPendientes(j.pendientes || [])
    } catch { /* sin conexión: se reintenta al recargar */ }
  }

  async function pagarA(persona: string, monto: number) {
    if (!confirm(`¿Pagar ${fmt(monto)} a ${persona} desde la caja?\nQueda registrado como retiro del turno.`)) return
    setPagando(persona)
    try {
      const r = await fetch('/api/reembolsos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ persona }) })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.ok) mostrarMensaje(`Pagado ${fmt(j.monto)} a ${j.persona} ✓`, 'ok')
      else mostrarMensaje(j?.error || 'No se pudo pagar', 'err')
    } catch { mostrarMensaje('Sin conexión con el servidor', 'err') }
    setPagando(null)
    cargarPendientes()
  }

  async function cargarGastos() {
    setCargando(true)
    const empresaId = await getEmpresaIdActual()
    if (!empresaId) { setCargando(false); return }

    const desde = new Date(filtroFecha + 'T00:00:00').toISOString()
    const hasta = new Date(filtroFecha + 'T23:59:59').toISOString()

    let query = supabase
      .from('gastos')
      .select('*')
      .eq('empresa_id', empresaId)
      .gte('created_at', desde)
      .lte('created_at', hasta)
      .order('created_at', { ascending: false })

    if (filtroCategoria !== 'todas') query = query.eq('categoria', filtroCategoria)
    if (filtroCajero !== 'todos') query = query.eq('cajero', filtroCajero)

    const { data } = await query
    setGastos(data || [])
    setCargando(false)
    if (puedeGestionar()) cargarComprobantes((data || []).map((g: Gasto) => g.id))
  }

  async function cargarComprobantes(ids: string[]) {
    if (ids.length === 0) { setComps({}); return }
    try {
      const r = await fetch('/api/comprobantes?gastos=' + ids.join(','), { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) return
      const m: Record<string, Comprobante[]> = {}
      for (const c of j.comprobantes as Comprobante[]) if (c.gasto_id) (m[c.gasto_id] ||= []).push(c)
      setComps(m)
    } catch { /* sin conexión */ }
  }

  async function subirArchivo(gastoId: string, archivo: File, extra: { numero_operacion?: string; monto?: string; fecha_pago?: string }) {
    if (archivo.size > 5 * 1024 * 1024) return 'El archivo supera 5 MB'
    const fd = new FormData()
    fd.append('archivo', archivo)
    fd.append('gasto_id', gastoId)
    if (extra.numero_operacion) fd.append('numero_operacion', extra.numero_operacion)
    if (extra.monto) fd.append('monto', extra.monto)
    if (extra.fecha_pago) fd.append('fecha_pago', extra.fecha_pago)
    try {
      const r = await fetch('/api/comprobantes', { method: 'POST', credentials: 'same-origin', body: fd })
      const j = await r.json().catch(() => null)
      return r.ok && j?.ok ? null : (j?.error || 'No se pudo subir el comprobante')
    } catch { return 'Sin conexión con el servidor' }
  }

  async function confirmarAdjuntar() {
    if (!adjuntarA || !adjArchivo) { mostrarMensaje('Elige la foto o PDF del comprobante', 'err'); return }
    setSubiendo(true)
    const err = await subirArchivo(adjuntarA.id, adjArchivo, { numero_operacion: adjOp.trim(), monto: adjMonto, fecha_pago: adjFecha })
    setSubiendo(false)
    if (err) { mostrarMensaje(err, 'err'); return }
    mostrarMensaje('Comprobante guardado ✓', 'ok')
    setAdjuntarA(null); setAdjArchivo(null); setAdjOp(''); setAdjMonto(''); setAdjFecha('')
    cargarComprobantes(gastos.map(g => g.id))
  }

  async function verComprobante(c: Comprobante) {
    try {
      const r = await fetch('/api/comprobantes?ver=' + c.id, { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) { mostrarMensaje(j?.error || 'No se pudo abrir', 'err'); return }
      setVisor({ url: j.url, nombre: j.nombre || 'comprobante', pdf: c.tipo_mime === 'application/pdf', c })
    } catch { mostrarMensaje('Sin conexión con el servidor', 'err') }
  }

  async function buscar() {
    if (busqueda.trim().length < 2) { mostrarMensaje('Escribe al menos 2 letras o números', 'err'); return }
    setBuscando(true)
    try {
      const r = await fetch('/api/comprobantes?q=' + encodeURIComponent(busqueda.trim()), { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.ok) setResultados(j.comprobantes)
      else mostrarMensaje(j?.error || 'No se pudo buscar', 'err')
    } catch { mostrarMensaje('Sin conexión con el servidor', 'err') }
    setBuscando(false)
  }

  function mostrarMensaje(txt: string, tipo: 'ok'|'err') {
    setMensaje({ txt, tipo })
    setTimeout(() => setMensaje(null), 3500)
  }

  // El gasto lo valida y registra el SERVIDOR (/api/gastos): importe, autor y fecha salen de la sesión; un garzón con
  // monto >= 30.000 necesita una aprobación de administrador de un solo uso (token que emite /api/admin/verificar-pin).
  async function guardarGasto(cat: string, desc: string, mon: number, aprobacion?: string) {
    const empresaId = await getEmpresaIdActual()
    if (!empresaId) { mostrarMensaje('No hay empresa activa', 'err'); return }

    setGuardando(true)
    const r = await fetch('/api/gastos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categoria: cat, descripcion: desc, monto: mon, afecto_caja: pagoTrabajador ? false : afectoCaja, ...(pagoTrabajador && pagadoPor.trim() ? { pagado_por: pagadoPor.trim() } : {}), ...(aprobacion ? { aprobacion } : {}) })
    })
    const data = await r.json().catch(() => null)

    if (!r.ok || !data?.ok) {
      mostrarMensaje('Error: ' + (data?.error || 'no se pudo registrar el gasto'), 'err')
    } else {
      if (archivoForm && data.id) {
        const err = await subirArchivo(data.id, archivoForm, { numero_operacion: opForm.trim(), monto: String(mon) })
        mostrarMensaje(err ? 'Gasto registrado, pero el comprobante falló: ' + err : 'Gasto y comprobante registrados ✓', err ? 'err' : 'ok')
      } else mostrarMensaje('Gasto registrado', 'ok')
      setArchivoForm(null)
      setOpForm('')
      setCategoria('Ingredientes / Insumos')
      setDescripcion('')
      setMonto('')
      setPagadoPor('')
      setPagoTrabajador(false)
      cargarPendientes()
      setGastoPendiente(null)
      setEsperandoPin(false)
      setPinAdmin('')
      await cargarGastos()
    }
    setGuardando(false)
  }

  async function intentarGuardar() {
    if (!descripcion.trim()) { mostrarMensaje('Ingresa una descripcion', 'err'); return }
    if (!monto || parseInt(monto) <= 0) { mostrarMensaje('Ingresa un monto valido', 'err'); return }
    if (pagoTrabajador && !pagadoPor.trim()) { mostrarMensaje('Escribe el nombre del trabajador que lo pagó', 'err'); return }

    const montoNum = parseInt(monto)

    // Si monto >= 10000 y no es admin, pedir PIN
    if (montoNum >= 30000 && !gestor) {
      setGastoPendiente({ categoria, descripcion, monto: montoNum })
      setEsperandoPin(true)
      return
    }

    await guardarGasto(categoria, descripcion, montoNum)
  }

  async function verificarPin() {
    // El PIN del administrador se verifica en el SERVIDOR y a cambio se recibe una aprobación de un solo uso para ESTE gasto.
    if (!gastosPendiente) return
    const r = await fetch('/api/admin/verificar-pin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: pinAdmin, categoria: gastosPendiente.categoria, descripcion: gastosPendiente.descripcion, monto: gastosPendiente.monto })
    })
    const data = await r.json().catch(() => null)

    if (data?.ok && data.aprobacion) {
      await guardarGasto(gastosPendiente.categoria, gastosPendiente.descripcion, gastosPendiente.monto, data.aprobacion)
    } else {
      mostrarMensaje(r.status === 429 ? 'Demasiados intentos. Espera unos minutos.' : 'PIN admin incorrecto', 'err')
      setPinAdmin('')
    }
  }

  async function eliminarGasto(id: string) {
    if (!isAdmin) { mostrarMensaje('Solo el admin puede eliminar', 'err'); return }
    if (!confirm('Eliminar este gasto?')) return
    const { error } = await supabase.from('gastos').delete().eq('id', id)
    if (error) { mostrarMensaje('Error: ' + error.message, 'err') }
    else { mostrarMensaje('Eliminado', 'ok'); await cargarGastos() }
  }

  const totalFiltrado = gastos.reduce((s, g) => s + g.monto, 0)
  const cajeros = gastos.map(g => g.cajero).filter((c, i, a) => c && a.indexOf(c) === i)
  const fmt = (n: number) => '$' + n.toLocaleString('es-CL')

  const inp: React.CSSProperties = {
    background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8,
    color: 'var(--text)', padding: '10px 12px', fontFamily: 'var(--font)', fontSize: 14,
    outline: 'none', width: '100%'
  }

  return (
    <AuthGuard>
      <Nav active="/gastos" />
      <div style={{ maxWidth: 620, margin: '0 auto', padding: '20px 16px', fontFamily: 'var(--font)' }}>

        <div style={{ marginBottom: 20 }}>
          <div style={{ fontFamily: 'var(--display)', fontSize: 20, letterSpacing: 2, color: 'var(--gold)', marginBottom: 4 }}>GASTOS</div>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>Registro por turno y cajera</div>
          {mensaje && (
            <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, fontSize: 13,
              background: mensaje.tipo === 'ok' ? 'var(--green-bg)' : 'var(--red-bg)',
              border: '1px solid ' + (mensaje.tipo === 'ok' ? 'var(--green)' : 'var(--red)'),
              color: mensaje.tipo === 'ok' ? 'var(--green)' : 'var(--red)' }}>
              {mensaje.txt}
            </div>
          )}
        </div>

        {/* Formulario */}
        {!esperandoPin ? (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 20, marginBottom: 20 }}>
            <div style={{ fontSize: 12, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, marginBottom: 14 }}>
              Registrar gasto — {sesion?.nombre || 'Caja'}
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 5 }}>Categoria</label>
              <select value={categoria} onChange={e => setCategoria(e.target.value)} style={inp}>
                {CATEGORIAS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 5 }}>Descripcion</label>
              <input value={descripcion} onChange={e => setDescripcion(e.target.value)} placeholder="Ej: 2 harina pan, aceite..." style={inp} />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 5 }}>
                Monto {parseInt(monto) >= 30000 && !gestor && <span style={{ color: 'var(--warning)', fontSize: 11 }}> — requiere PIN admin</span>}
              </label>
              <input type="number" value={monto} onChange={e => setMonto(e.target.value)} placeholder="0" style={inp} />
            </div>
            <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 8 }}>¿Quién lo pagó?</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[['caja', 'Salió de la caja'], ['otro', 'Otro medio del negocio'], ['trabajador', 'Un trabajador (devolver)']].map(([k, label]) => {
                const activo = k === 'trabajador' ? pagoTrabajador : !pagoTrabajador && (k === 'caja' ? afectoCaja : !afectoCaja)
                return <button key={k} onClick={() => { if (k === 'trabajador') setPagoTrabajador(true); else { setPagoTrabajador(false); setAfectoCaja(k === 'caja') } }}
                  style={{ flex: '1 1 30%', padding: '10px', borderRadius: 8, cursor: 'pointer', fontFamily: 'var(--font)', fontSize: 13, border: '1px solid ' + (activo ? 'var(--gold)' : 'var(--border)'), background: activo ? 'var(--gold)' : 'transparent', color: activo ? 'var(--on-accent)' : 'var(--muted)', fontWeight: activo ? 700 : 400 }}>{label}</button>
              })}
            </div>
            {gestor && (
              <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ ...inp, cursor: 'pointer', fontSize: 13, color: archivoForm ? 'var(--green)' : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  📎 {archivoForm ? archivoForm.name : 'Adjuntar comprobante'}
                  <input type="file" accept="image/*,application/pdf" onChange={e => setArchivoForm(e.target.files?.[0] || null)} style={{ display: 'none' }} />
                </label>
                <input value={opForm} onChange={e => setOpForm(e.target.value)} maxLength={41} placeholder="N.º operación (opcional)" style={{ ...inp, fontSize: 13 }} />
              </div>
            )}
            {pagoTrabajador && (
              <div style={{ marginTop: 10 }}>
                <input list="lista-pagado-por" value={pagadoPor} onChange={e => setPagadoPor(e.target.value)} maxLength={60} placeholder="Nombre del trabajador (ej: Adriana Cáceres)" style={inp} />
                <datalist id="lista-pagado-por">{pendientes.map(p => <option key={p.persona} value={p.persona} />)}</datalist>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>No sale de la caja ahora. Queda en «Por devolver» hasta que se le pague.</div>
              </div>
            )}
          </div>
          <button onClick={intentarGuardar} disabled={guardando} style={{
              width: '100%', padding: 14, borderRadius: 10, border: 'none', cursor: 'pointer',
              background: 'var(--gold)', color: 'var(--on-accent)', fontSize: 15, fontWeight: 700, fontFamily: 'var(--font)'
            }}>
              {guardando ? 'Guardando...' : 'Guardar gasto'}
            </button>
          </div>
        ) : (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 20, marginBottom: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Gasto de {fmt(gastosPendiente?.monto || 0)} requiere autorizacion</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 16 }}>Ingresa el PIN del administrador para continuar</div>
            <input type="password" value={pinAdmin} onChange={e => setPinAdmin(e.target.value)}
              placeholder="PIN admin" maxLength={8} style={{ ...inp, marginBottom: 12, letterSpacing: 4, fontSize: 20, textAlign: 'center' as const }} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button onClick={() => { setEsperandoPin(false); setPinAdmin(''); setGastoPendiente(null) }}
                style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--muted)', cursor: 'pointer', fontFamily: 'var(--font)' }}>
                Cancelar
              </button>
              <button onClick={verificarPin} disabled={pinAdmin.length < 4}
                style={{ padding: 12, borderRadius: 10, border: 'none', background: 'var(--gold)', color: 'var(--on-accent)', cursor: 'pointer', fontWeight: 700, fontFamily: 'var(--font)', opacity: pinAdmin.length < 4 ? 0.5 : 1 }}>
                Autorizar
              </button>
            </div>
          </div>
        )}

        {/* Por devolver: gastos que pagó un trabajador con su dinero */}
        {pendientes.length > 0 && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--gold)', borderRadius: 14, padding: 16, marginBottom: 20 }}>
            <div style={{ fontSize: 12, color: 'var(--gold)', letterSpacing: 1, textTransform: 'uppercase' as const, fontWeight: 700, marginBottom: 10 }}>Por devolver a trabajadores</div>
            {pendientes.map(p => (
              <div key={p.persona} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{p.persona}</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>{p.gastos} gasto(s)</div>
                </div>
                <div style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--gold)' }}>{fmt(p.pendiente)}</div>
                {gestor && (
                  <button onClick={() => pagarA(p.persona, p.pendiente)} disabled={pagando === p.persona}
                    style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--green)', color: '#fff', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)' }}>
                    {pagando === p.persona ? '...' : 'Pagar'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Buscar comprobantes (admin o encargado) */}
        {gestor && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 16, marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, marginBottom: 10 }}>📎 Buscar comprobante</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={busqueda} onChange={e => setBusqueda(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') buscar() }}
                placeholder="N.º de operación, nombre o descripción (ej: Renata)" style={{ ...inp, fontSize: 13 }} />
              <button onClick={buscar} disabled={buscando} style={{ padding: '0 16px', borderRadius: 8, border: 'none', background: 'var(--gold)', color: 'var(--on-accent)', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)' }}>{buscando ? '...' : 'Buscar'}</button>
            </div>
            {resultados && (
              <div style={{ marginTop: 10 }}>
                {resultados.length === 0 ? <div style={{ fontSize: 13, color: 'var(--muted)', padding: '8px 0' }}>Sin comprobantes para esa búsqueda</div> : resultados.map(c => (
                  <div key={c.id} onClick={() => verComprobante(c)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderTop: '1px solid var(--border)', cursor: 'pointer' }}>
                    <div>
                      <div style={{ fontSize: 13 }}>{c.gasto?.descripcion || 'Gasto eliminado'}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{c.numero_operacion ? '#' + c.numero_operacion + ' · ' : ''}{c.fecha_pago || (c.gasto ? new Date(c.gasto.created_at).toLocaleDateString('es-CL') : '')}</div>
                    </div>
                    <div style={{ fontFamily: 'var(--mono)', color: 'var(--gold)', fontWeight: 700, whiteSpace: 'nowrap' }}>📎 {fmt(c.monto ?? c.gasto?.monto ?? 0)}</div>
                  </div>
                ))}
                <button onClick={() => { setResultados(null); setBusqueda('') }} style={{ marginTop: 6, background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 12 }}>Cerrar búsqueda</button>
              </div>
            )}
          </div>
        )}

        {/* Filtros */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 16, marginBottom: 16 }}>
          <div style={{ fontSize: 12, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, marginBottom: 12 }}>Filtros</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Fecha</label>
              <input type="date" value={filtroFecha} onChange={e => setFiltroFecha(e.target.value)} style={{ ...inp, fontSize: 12 }} />
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Categoria</label>
              <select value={filtroCategoria} onChange={e => setFiltroCategoria(e.target.value)} style={{ ...inp, fontSize: 12 }}>
                <option value="todas">Todas</option>
                <option value="ingredientes">Ingredientes</option>
                <option value="arriendo">Arriendo</option>
                <option value="sueldos">Sueldos</option>
                <option value="servicios">Servicios</option>
                <option value="varios">Varios</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Cajera</label>
              <select value={filtroCajero} onChange={e => setFiltroCajero(e.target.value)} style={{ ...inp, fontSize: 12 }}>
                <option value="todos">Todas</option>
                {cajeros.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
        </div>

        {/* Lista */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const }}>
              {gastos.length} gastos
            </div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 18, color: 'var(--gold)', fontWeight: 700 }}>{fmt(totalFiltrado)}</div>
          </div>

          {cargando ? (
            <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: 20 }}>Cargando...</div>
          ) : gastos.length === 0 ? (
            <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: 20 }}>Sin gastos para este filtro</div>
          ) : gastos.map(g => (
            <div key={g.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
              <div>
                <div style={{ fontSize: 14 }}>{g.descripcion}</div>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                  {g.categoria} · {g.cajero || 'sin cajera'} · {new Date(g.created_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })} · {g.pagado_por ? `Pagó ${g.pagado_por} (por devolver)` : g.afecto_caja === false ? 'NO afecto caja' : 'Sale de caja'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontFamily: 'var(--mono)', color: g.monto >= 10000 ? 'var(--warning)' : 'var(--gold)', fontWeight: 700 }}>{fmt(g.monto)}</span>
                {gestor && (comps[g.id]?.length
                  ? <button onClick={() => verComprobante(comps[g.id][0])} title="Ver comprobante" style={{ background: 'transparent', border: '1px solid var(--green)', borderRadius: 6, color: 'var(--green)', cursor: 'pointer', fontSize: 13, padding: '2px 6px' }}>📎{comps[g.id].length > 1 ? comps[g.id].length : ''}</button>
                  : <button onClick={() => { setAdjuntarA(g); setAdjMonto(String(g.monto)) }} title="Adjuntar comprobante" style={{ background: 'transparent', border: '1px dashed var(--border)', borderRadius: 6, color: 'var(--muted)', cursor: 'pointer', fontSize: 13, padding: '2px 6px' }}>+📎</button>)}
                {isAdmin && (
                  <button onClick={() => eliminarGasto(g.id)} style={{ background: 'transparent', border: 'none', color: 'var(--red)', cursor: 'pointer', fontSize: 15 }}>x</button>
                )}
              </div>
            </div>
          ))}
        </div>

      </div>

      {/* Adjuntar comprobante a un gasto existente */}
      {adjuntarA && (
        <div onClick={() => !subiendo && setAdjuntarA(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 20, width: '100%', maxWidth: 420, fontFamily: 'var(--font)' }}>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Adjuntar comprobante</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>{adjuntarA.descripcion} · {fmt(adjuntarA.monto)}</div>
            <label style={{ ...inp, display: 'block', cursor: 'pointer', marginBottom: 10, color: adjArchivo ? 'var(--green)' : 'var(--muted)', fontSize: 13 }}>
              📎 {adjArchivo ? adjArchivo.name : 'Elegir foto o PDF'}
              <input type="file" accept="image/*,application/pdf" onChange={e => setAdjArchivo(e.target.files?.[0] || null)} style={{ display: 'none' }} />
            </label>
            <input value={adjOp} onChange={e => setAdjOp(e.target.value)} maxLength={41} placeholder="N.º de operación (ej: 194042702952)" style={{ ...inp, marginBottom: 10, fontSize: 13 }} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
              <input type="number" value={adjMonto} onChange={e => setAdjMonto(e.target.value)} placeholder="Monto pagado" style={{ ...inp, fontSize: 13 }} />
              <input type="date" value={adjFecha} onChange={e => setAdjFecha(e.target.value)} style={{ ...inp, fontSize: 13 }} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button onClick={() => setAdjuntarA(null)} disabled={subiendo} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--muted)', cursor: 'pointer', fontFamily: 'var(--font)' }}>Cancelar</button>
              <button onClick={confirmarAdjuntar} disabled={subiendo || !adjArchivo} style={{ padding: 12, borderRadius: 10, border: 'none', background: 'var(--gold)', color: 'var(--on-accent)', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)', opacity: adjArchivo ? 1 : 0.5 }}>{subiendo ? 'Subiendo...' : 'Guardar'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Visor de comprobante */}
      {visor && (
        <div onClick={() => setVisor(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', borderRadius: 14, padding: 14, width: '100%', maxWidth: 520, maxHeight: '92vh', display: 'flex', flexDirection: 'column', fontFamily: 'var(--font)' }}>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>
              {visor.c.numero_operacion ? 'Operación #' + visor.c.numero_operacion + ' · ' : ''}{visor.c.monto ? fmt(visor.c.monto) + ' · ' : ''}{visor.c.fecha_pago || ''} · subido por {visor.c.subido_por || '—'}
            </div>
            <div style={{ flex: 1, overflow: 'auto', textAlign: 'center' }}>
              {visor.pdf
                ? <iframe src={visor.url} style={{ width: '100%', height: '70vh', border: 'none' }} />
                : <img src={visor.url} alt="Comprobante" style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: 8 }} />}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
              <a href={visor.url} target="_blank" rel="noopener noreferrer" download={visor.nombre} style={{ padding: 12, borderRadius: 10, background: 'var(--gold)', color: 'var(--on-accent)', fontWeight: 700, textAlign: 'center', textDecoration: 'none' }}>Abrir / descargar</a>
              <button onClick={() => setVisor(null)} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--muted)', cursor: 'pointer', fontFamily: 'var(--font)' }}>Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </AuthGuard>
  )
}
