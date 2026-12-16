'use client'
import { useCallback, useEffect, useState } from 'react'
import Nav from '@/components/Nav'
import AuthGuard from '@/components/AuthGuard'

type Usuario = { id: string; nombre: string; rol: 'encargado' | 'garzon'; activo: boolean; tiene_pin: boolean }
const NOMBRE_ROL = { encargado: '🔑 Encargada/o', garzon: '👤 Cajera/o' }

export default function UsuariosPage() {
  const [lista, setLista] = useState<Usuario[]>([])
  const [cargando, setCargando] = useState(true)
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [nombre, setNombre] = useState('')
  const [rol, setRol] = useState<'encargado' | 'garzon'>('encargado')
  const [pin, setPin] = useState('')
  const [editando, setEditando] = useState<string | null>(null)
  const [pinNuevo, setPinNuevo] = useState('')

  const [actual, setActual] = useState('')
  const [miPin, setMiPin] = useState('')

  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/usuarios', { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.ok) setLista(j.usuarios)
      else setMsg({ t: j?.error || 'No se pudo leer', ok: false })
    } catch { setMsg({ t: 'Sin conexión con el servidor', ok: false }) }
    setCargando(false)
  }, [])
  useEffect(() => { cargar() }, [cargar])

  async function accion(cuerpo: Record<string, unknown>, okMsg: string): Promise<boolean> {
    setOcupado(true); setMsg(null)
    let bien = false
    try {
      const r = await fetch('/api/usuarios', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
      const j = await r.json().catch(() => null)
      bien = r.ok && !!j?.ok
      setMsg(bien ? { t: okMsg, ok: true } : { t: j?.error || 'No se pudo guardar', ok: false })
    } catch { setMsg({ t: 'Sin conexión con el servidor', ok: false }) }
    setOcupado(false)
    if (bien) await cargar()
    return bien
  }

  const card: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 16, marginBottom: 14 }
  const inp: React.CSSProperties = { background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', padding: '10px 12px', fontFamily: 'var(--font)', fontSize: 16, width: '100%', boxSizing: 'border-box', marginTop: 4 }
  const btn = (p = true): React.CSSProperties => ({ padding: '10px 14px', borderRadius: 8, border: p ? 'none' : '1px solid var(--border)', background: p ? 'var(--gold)' : 'transparent', color: p ? 'var(--on-accent)' : 'var(--text)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font)' })
  const soloPin = (v: string) => v.replace(/\D/g, '').slice(0, 4)

  return (
    <AuthGuard rolRequerido="admin">
      <Nav active="/usuarios" />
      <main style={{ maxWidth: 620, margin: '0 auto', padding: '20px 16px', fontFamily: 'var(--font)' }}>
        <h1 style={{ fontFamily: 'var(--display)', fontSize: 20, letterSpacing: 2, color: 'var(--gold)', marginBottom: 12 }}>USUARIOS</h1>
        {msg && <div role="status" style={{ ...card, padding: 12, borderColor: msg.ok ? 'var(--green)' : 'var(--red)', color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.t}</div>}

        {cargando ? <p>Cargando…</p> : lista.map(u => (
          <section key={u.id} style={{ ...card, opacity: u.activo ? 1 : .6 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{u.nombre}</div>
            <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>{NOMBRE_ROL[u.rol]} · {!u.activo ? 'Desactivado' : u.tiene_pin ? 'Activo' : 'Falta ponerle PIN'}</div>
            {editando === u.id ? (
              <form onSubmit={async e => { e.preventDefault(); if (await accion({ accion: 'pin', id: u.id, pin: pinNuevo }, `PIN de ${u.nombre} guardado`)) { setEditando(null); setPinNuevo('') } }}>
                <label style={{ fontSize: 13 }}>PIN nuevo (4 números)
                  <input style={inp} type="password" inputMode="numeric" autoComplete="new-password" value={pinNuevo} onChange={e => setPinNuevo(soloPin(e.target.value))} /></label>
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button type="submit" style={btn()} disabled={ocupado || pinNuevo.length !== 4}>Guardar PIN</button>
                  <button type="button" style={btn(false)} onClick={() => { setEditando(null); setPinNuevo('') }}>Volver</button>
                </div>
              </form>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button style={btn(u.tiene_pin ? false : true)} disabled={ocupado} onClick={() => { setEditando(u.id); setPinNuevo('') }}>{u.tiene_pin ? 'Cambiar PIN' : 'Poner PIN'}</button>
                <button style={btn(false)} disabled={ocupado} onClick={() => { if (!u.activo || confirm(`¿Desactivar a ${u.nombre}? No podrá volver a entrar. Si tiene una sesión abierta, sigue hasta 12 horas.`)) accion({ accion: 'activar', id: u.id, activo: !u.activo }, u.activo ? 'Usuario desactivado' : 'Usuario activado') }}>{u.activo ? 'Desactivar' : 'Activar'}</button>
              </div>
            )}
          </section>
        ))}

        <form style={card} onSubmit={async e => { e.preventDefault(); if (await accion({ accion: 'crear', nombre, rol, pin }, 'Usuario creado')) { setNombre(''); setPin('') } }}>
          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Usuario nuevo</h2>
          <label style={{ fontSize: 13 }}>Nombre<input style={inp} value={nombre} onChange={e => setNombre(e.target.value)} maxLength={60} /></label>
          <label style={{ fontSize: 13, display: 'block', marginTop: 10 }}>Tipo
            <select style={inp} value={rol} onChange={e => setRol(e.target.value as 'encargado' | 'garzon')}>
              <option value="encargado">Encargada/o: caja, cierre, gastos, vouchers, productos y ventas</option>
              <option value="garzon">Cajera/o: caja y cocina</option>
            </select></label>
          <label style={{ fontSize: 13, display: 'block', marginTop: 10 }}>PIN (4 números)
            <input style={inp} type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={e => setPin(soloPin(e.target.value))} /></label>
          <button type="submit" style={{ ...btn(), marginTop: 12 }} disabled={ocupado || nombre.trim().length < 2 || pin.length !== 4}>Crear usuario</button>
        </form>
        <form style={card} onSubmit={async e => { e.preventDefault(); if (await accion({ accion: 'mi_pin', actual, pin: miPin }, 'Tu PIN de administrador cambió')) { setActual(''); setMiPin('') } }}>
          <h2 style={{ fontSize: 16, marginBottom: 4 }}>Mi PIN de administrador</h2>
          <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>Solo tú debes conocerlo. De 6 a 8 números.</p>
          <label style={{ fontSize: 13 }}>PIN actual<input style={inp} type="password" autoComplete="current-password" value={actual} onChange={e => setActual(e.target.value.slice(0, 64))} /></label>
          <label style={{ fontSize: 13, display: 'block', marginTop: 10 }}>PIN nuevo<input style={inp} type="password" inputMode="numeric" autoComplete="new-password" value={miPin} onChange={e => setMiPin(e.target.value.replace(/\D/g, '').slice(0, 8))} /></label>
          <button type="submit" style={{ ...btn(), marginTop: 12 }} disabled={ocupado || !actual || miPin.length < 6}>Cambiar mi PIN</button>
        </form>
      </main>
    </AuthGuard>
  )
}
