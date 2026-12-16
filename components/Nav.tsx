'use client'
import { useEffect, useState } from 'react'
import { getSesion } from '@/lib/auth'
import AvisoPrestamos from '@/components/AvisoPrestamos'

const LINKS_ADMIN = [
  { href: '/', label: '🧾 Caja' },
  { href: '/cocina', label: '🍳 Cocina' },
  { href: '/por-cobrar', label: '🧾 Por cobrar' },
  { href: '/consumos', label: '🍽️ Consumos' },
  { href: '/prestamos', label: '🤝 Préstamos' },
  { href: '/productos', label: '🏷️ Productos' },
  { href: '/gastos', label: '💸 Gastos' },
  { href: '/propinas', label: '💰 Propinas' },
  { href: '/reportes', label: '📊 Reportes' },
  { href: '/costeo', label: '🧮 Costeo' },
  { href: '/stock', label: '📦 Stock' },
  { href: '/cierre', label: '🔒 Cierre' },
  { href: '/configuracion/mercadopago', label: '💳 Mercado Pago' },
  { href: '/usuarios', label: '👥 Usuarios' },
]

const LINKS_ENCARGADO = [
  { href: '/', label: '🧾 Caja' },
  { href: '/cocina', label: '🍳 Cocina' },
  { href: '/por-cobrar', label: '🧾 Por cobrar' },
  { href: '/consumos', label: '🍽️ Consumos' },
  { href: '/productos', label: '🏷️ Productos' },
  { href: '/gastos', label: '💸 Gastos' },
  { href: '/propinas', label: '💰 Propinas' },
  { href: '/reportes', label: '📊 Ventas' },
  { href: '/cierre', label: '🔒 Cierre' },
]

const LINKS_GARZON = [
  { href: '/', label: '🧾 Caja' },
  { href: '/cocina', label: '🍳 Cocina' },
  { href: '/por-cobrar', label: '🧾 Por cobrar' },
  { href: '/consumos', label: '🍽️ Consumos' },
  { href: '/gastos', label: '💸 Gastos' },
  { href: '/cierre', label: '🔒 Turno y arqueo' },
]
  

export default function Nav({ active }: { active: string }) {
  const [hora, setHora] = useState('')
  const [links, setLinks] = useState(LINKS_GARZON)

  useEffect(() => {
    const sesion = getSesion()
    setLinks(sesion?.rol === 'admin' ? LINKS_ADMIN : sesion?.rol === 'encargado' ? LINKS_ENCARGADO : LINKS_GARZON)
    const tick = setInterval(() => {
      setHora(new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }))
    }, 1000)
    return () => clearInterval(tick)
  }, [])

  return (
    <header style={{ background: 'var(--navy)', borderBottom: '3px solid var(--brand-orange)', position: 'sticky', top: 0, zIndex: 100 }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '8px 16px', justifyContent: 'space-between' }}>
        <span style={{ fontFamily: 'var(--display)', fontSize: 18, letterSpacing: 3, color: 'var(--on-navy)' }}>LA FELICITTA</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AvisoPrestamos />
          <span style={{ fontFamily: 'var(--mono)', fontSize: 13, color: 'var(--on-navy-muted)' }}>{hora}</span>
        </span>
      </div>
      <div style={{ display: 'flex', borderTop: '1px solid var(--navy-2)', overflowX: 'auto' }}>
        {links.map(link => (
          <a key={link.href} href={link.href} style={{
            flex: 1, textAlign: 'center', padding: '10px 8px', fontSize: 12, fontWeight: 600,
            textDecoration: 'none', fontFamily: 'var(--font)', whiteSpace: 'nowrap',
            borderBottom: active === link.href ? '3px solid var(--accent-on-navy)' : '3px solid transparent',
            color: active === link.href ? 'var(--on-navy)' : 'var(--on-navy-muted)',
            background: 'transparent', transition: 'color .15s',
          }}>
            {link.label}
          </a>
        ))}
      </div>
    </header>
  )
}
