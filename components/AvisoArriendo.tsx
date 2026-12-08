'use client'
// Aviso fijo en Caja: cada día hay que apartar la cuota del arriendo de la venta.
// Lo ven todos (cajera y admin). Verde si los días anteriores están pagados; rojo si alguna cuota venció sin pago. Se actualiza cada minuto.
import { useCallback, useEffect, useState } from 'react'

const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-CL')
type E = { cuota: number; pendiente: number; diasPendientes: number; alDia: boolean }

export default function AvisoArriendo() {
  const [e, setE] = useState<E | null>(null)

  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/arriendo', { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.ok) setE(j)
    } catch { /* sin conexión: se conserva lo último */ }
  }, [])

  useEffect(() => {
    cargar()
    const t = setInterval(() => { if (document.visibilityState === 'visible') cargar() }, 60000)
    window.addEventListener('focus', cargar)
    return () => { clearInterval(t); window.removeEventListener('focus', cargar) }
  }, [cargar])

  if (!e) return null
  const rojo = !e.alDia
  return (
    <div role={rojo ? 'alert' : 'status'} className="no-print"
      style={{ background: rojo ? '#B91C1C' : '#166534', color: '#fff', padding: '8px 14px', fontSize: 15, fontWeight: 700, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>🏠 ARRIENDO: hoy hay que apartar {fmt(e.cuota)} de la venta (se transfiere después del cierre).</span>
      {rojo
        ? <span style={{ background: 'rgba(255,255,255,.18)', padding: '2px 10px', borderRadius: 12 }}>
            ⚠ Atrasado {fmt(e.pendiente)}{e.diasPendientes > 1 ? ` · ${e.diasPendientes} días` : ''}
          </span>
        : <span style={{ background: 'rgba(255,255,255,.18)', padding: '2px 10px', borderRadius: 12 }}>✓ Días anteriores pagados</span>}
    </div>
  )
}
