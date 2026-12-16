'use client'
import { estadoPagoParaMetodo, esCortesia } from '@/lib/estados'
import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { MENU, MESAS, METODOS_PAGO, CATEGORIAS, cargarDatosEmpresa, type Producto } from '@/lib/menu'
import { getEmpresaIdActual, getSesion, puedeGestionar } from '@/lib/auth'
import { huellaComanda, crearGestorIntenciones, recuperarPendiente, resolverHuerfanas, guardarComandaIdempotente, type Canal } from '@/lib/intencionComanda'
import AuthGuard from '@/components/AuthGuard'
import { componerCliente } from '@/lib/clienteAbono'
import SesionBar from '@/components/SesionBar'
import AvisoConsumos, { EVENTO_CONSUMOS } from '@/components/AvisoConsumos'
import AvisoPrestamos from '@/components/AvisoPrestamos'
import AvisoArriendo from '@/components/AvisoArriendo'
import BotonCobrarPoint from '@/components/BotonCobrarPoint'
import { useEmpresaNombre } from '@/lib/useEmpresaNombre'
import { useEmpresaLogo } from '@/lib/useEmpresaLogo'

interface ItemComanda {
  id: number
  producto: Producto
  cantidad: number
  nota: string
}

// Un gestor por carga de página: la clave se conserva en memoria aunque falle el almacenamiento; una intención por pestaña.
const gestorComanda = crearGestorIntenciones({
  local: typeof window !== 'undefined' ? safeStorage('localStorage') : null,
  sesion: typeof window !== 'undefined' ? safeStorage('sessionStorage') : null,
  nuevoUuid: () => crypto.randomUUID(),
  canal: () => (typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('lf_comanda_tabs') as unknown as Canal : null), // para saber si la página anterior sigue viva
})
function safeStorage(n: 'localStorage' | 'sessionStorage'): Storage | null { try { return window[n] } catch { return null } }

export default function CajaPage() {
  const [mesa, setMesa] = useState('Mesa 1')
  const [mesero, setMesero] = useState('')
  const [personas, setPersonas] = useState(2)
  const [items, setItems] = useState<ItemComanda[]>([])
  const [menu, setMenu] = useState<Producto[]>(MENU)
  const [categorias, setCategorias] = useState<string[]>(CATEGORIAS)
  const [mesas, setMesas] = useState<string[]>(MESAS)
  const [metodosPago, setMetodosPago] = useState<string[]>(METODOS_PAGO)
  const [cargandoCatalogo, setCargandoCatalogo] = useState(true)
  const [categoriaActiva, setCategoriaActiva] = useState(CATEGORIAS[0] || '')
  const [busqueda, setBusqueda] = useState('')
  const [guardando, setGuardando] = useState(false)
  // Folio de la comanda: lo asigna la base al guardar (nunca localStorage ni contadores del navegador)
  const [inciertas, setInciertas] = useState<{ tab: string; clave: string; mesa?: string; total?: number }[]>([])
  const [numeroComanda, setNumeroComanda] = useState<number | null>(null)
  const [hora, setHora] = useState('')
  const [mensaje, setMensaje] = useState<{txt: string, tipo: 'ok'|'err'} | null>(null)
  const [tabMovil, setTabMovil] = useState<'menu'|'comanda'>('menu')
  const [cajaAbierta, setCajaAbierta] = useState<boolean | null>(null)
  const [turnoAbierto, setTurnoAbierto] = useState<boolean | null>(null)   // turno v2 abierto: sin él no se puede COBRAR (la base también lo rechaza)

  // FLUJO: paso 1 = enviar a cocina, paso 2 = cobrar
  const [ventaId, setVentaId] = useState<string | null>(null)
  const [enviada, setEnviada] = useState(false)
  const [cobrada, setCobrada] = useState(false)

  // MODAL COBRO
  const [modalCobro, setModalCobro] = useState(false)
  const [disparoPoint, setDisparoPoint] = useState(0)
  const [metodoPago, setMetodoPago] = useState('')
  const [pagosMixtos, setPagosMixtos] = useState({ Efectivo: '', Débito: '', Transferencia: '', Crédito: '' })
  const [cobrando, setCobrando] = useState(false)
  const [abonoMonto, setAbonoMonto] = useState('')
  const [abonoMedio, setAbonoMedio] = useState('')
  const [abonoCliente, setAbonoCliente] = useState('')
  const [abonoTelefono, setAbonoTelefono] = useState('')
  const [abonando, setAbonando] = useState(false)
  const [consumoTrabajador, setConsumoTrabajador] = useState('')
  const [registrandoConsumo, setRegistrandoConsumo] = useState(false)
  const [nombresTrabajadores, setNombresTrabajadores] = useState<string[]>([])
  const [propinaMonto, setPropinaMonto] = useState('')
  const [propinaEmpleado, setPropinaEmpleado] = useState('')

  const esDueno = getSesion()?.rol === 'admin'
  const esAdmin = puedeGestionar() // dueño o encargado
  const empresaNombre = useEmpresaNombre('LA FELICITTA')
  const empresaLogo = useEmpresaLogo('/logo-lafelicitta.png')

  useEffect(() => {
    inicializarCaja()

    // Actualizar reloj cada segundo
    const tick = setInterval(() => {
      setHora(new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }))
    }, 1000)

    // Re-verificar estado de caja cada 60 segundos para detectar si se abrió/cerró desde otra sesión
    // La caja NUNCA se cierra automáticamente — solo se re-consulta el estado real en Supabase
    const poll = setInterval(() => {
      verificarApertura()
    }, 60000)

    return () => { clearInterval(tick); clearInterval(poll) }
  }, [])

  // Identidad de pestaña: latido mientras la página vive y liberación al salir (permite detectar una pestaña duplicada y recuperar tras recargar).
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined
    gestorComanda.iniciar().then(() => { gestorComanda.latido(); t = setInterval(() => gestorComanda.latido(), 20000) })
    const ver = () => { if (document.visibilityState === 'visible') gestorComanda.latido() }
    const salir = () => gestorComanda.liberar()
    document.addEventListener('visibilitychange', ver)
    window.addEventListener('pagehide', salir)
    return () => { if (t) clearInterval(t); document.removeEventListener('visibilitychange', ver); window.removeEventListener('pagehide', salir) }
  }, [])

  async function inicializarCaja() {
    verificarApertura()

    const catalogo = await cargarCatalogo()

    if (typeof window !== 'undefined') {
      const editarId = new URLSearchParams(window.location.search).get('editar')
      if (editarId) cargarComandaParaEditar(editarId, catalogo.menu)
      else recuperarComandaPendiente(catalogo.menu)
    }
  }

  // Recarga con una comanda enviada cuya respuesta se perdió: si la base ya la tiene, se vuelve a abrir (mismo folio); si no, la clave queda para el reintento.
  async function recuperarComandaPendiente(menuActual: Producto[]) {
    try {
      const empresaId = await getEmpresaIdActual()
      if (!empresaId) return
      await gestorComanda.iniciar()                      // decide la identidad de la pestaña (¿sigue viva la anterior?) antes de leer nada
      const data = await recuperarPendiente(supabase, gestorComanda, empresaId)
      if (data) {
        await cargarComandaParaEditar(data.id, menuActual)
        gestorComanda.cerrar()
        mostrarMensaje(`Se recuperó la comanda #${data.numero}, que ya estaba guardada (no se creó otra)`, 'ok')
      }
      await revisarPendientesInciertos(empresaId, !data, menuActual)
    } catch { /* sin conexión: se reintenta al enviar */ }
  }

  // Pedidos inciertos de una página que ya no existe: si la base los tiene se recuperan (mismo folio); si no se puede confirmar, se BLOQUEA otro envío.
  async function revisarPendientesInciertos(empresaId: string, abrir: boolean, menuActual?: Producto[]): Promise<boolean> {
    await gestorComanda.iniciar()
    const r = await resolverHuerfanas(supabase, gestorComanda, empresaId)
    setInciertas(r.inciertas)
    if (r.recuperadas.length) {
      const n = r.recuperadas.map(x => '#' + x.numero).join(', ')
      if (abrir && items.length === 0 && !ventaId) await cargarComandaParaEditar(r.recuperadas[0].id, menuActual)
      mostrarMensaje(`Un pedido anterior ya estaba guardado: comanda ${n}. No se creó otra`, 'ok')
      return !abrir
    }
    return r.inciertas.length > 0
  }

  async function cargarCatalogo() {
    const empresaId = await getEmpresaIdActual()
    if (!empresaId) {
      setCargandoCatalogo(false)
      return { menu: MENU, categorias: CATEGORIAS, mesas: MESAS, metodosPago: METODOS_PAGO }
    }

    try {
      const datos = await cargarDatosEmpresa(empresaId)
      const categoriasConProductos = Array.from(new Set(
        datos.menu
          .map(producto => producto.categoria)
          .filter(categoria => !esCategoriaSinCategoria(categoria))
      ))
      const categoriasFinales = datos.categorias.length > 0
        ? unirCategorias(datos.categorias, categoriasConProductos)
        : categoriasConProductos

      setMenu(datos.menu)
      setCategorias(categoriasFinales)
      setMesas(datos.mesas)
      setMetodosPago(datos.metodosPago)
      setCategoriaActiva(prev => {
        const existe = categoriasFinales.some(categoria => normalizarTexto(categoria) === normalizarTexto(prev))
        const tieneProductos = datos.menu.some(producto => normalizarTexto(producto.categoria) === normalizarTexto(prev))
        if (existe && tieneProductos) return prev
        return categoriasConProductos[0] || categoriasFinales[0] || ''
      })
      setMesa(prev => datos.mesas.includes(prev) ? prev : datos.mesas[0] || 'Mesa 1')
      return datos
    } catch {
      return { menu: MENU, categorias: CATEGORIAS, mesas: MESAS, metodosPago: METODOS_PAGO }
    } finally {
      setCargandoCatalogo(false)
    }
  }

  async function verificarApertura() {
    const empresaId = await getEmpresaIdActual()
    if (!empresaId) { setCajaAbierta(puedeGestionar()); return }
    const { data, error } = await supabase
      .from('aperturas_caja')
      .select('id')
      .eq('empresa_id', empresaId)
      .eq('estado', 'abierta')
      .eq('modelo', 'v2')
      .limit(1)
    const hay = !!(data && data.length > 0)
    if (!error) setTurnoAbierto(hay)
    setCajaAbierta(puedeGestionar() ? true : (error ? false : hay))
  }

  const total = items.reduce((s, i) => s + i.producto.precio * i.cantidad, 0)
  const fmt = (n: number) => '$' + n.toLocaleString('es-CL')
  function imprimirComandaRaw(numeroTicket: number, printWindow?: Window | null) {
    const payload = {
      empresa: empresaNombre,
      tipo: mesa.toLowerCase().includes('llevar') ? 'PARA LLEVAR' : mesa.toLowerCase().includes('delivery') ? 'DELIVERY' : 'SERVIR EN MESA',
      comanda: String(numeroTicket).padStart(3, '0'),
      mesa,
      fecha: new Date().toLocaleDateString('es-CL') + ' ' + new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }),
      items: items.map(i => ({
        cantidad: i.cantidad,
        nombre: i.producto.nombre,
        precio: i.cantidad * i.producto.precio,
        detalle: i.producto.ingredientes || '',
        nota: i.nota || ''
      })),
      total
    }
    const url = 'http://127.0.0.1:9109/print?d=' + encodeURIComponent(JSON.stringify(payload))
    try {
      if (printWindow && !printWindow.closed) {
        printWindow.location.href = url
      } else {
        window.open(url, 'lf_print', 'width=360,height=220')
      }
      mostrarMensaje('Comanda enviada a impresora ✓', 'ok')
    } catch {
      mostrarMensaje('No se pudo abrir la impresora local', 'err')
    }
  }

  const totalItems = items.reduce((s, i) => s + i.cantidad, 0)
  const esPagoMixto = metodoPago === 'Mixto'
  const montoMixto = Object.values(pagosMixtos).reduce((s, v) => s + (parseInt(v || '0') || 0), 0)
  const restanteMixto = total - montoMixto
  const detalleMetodoPago = esPagoMixto
    ? 'Mixto: ' + Object.entries(pagosMixtos).filter(([, v]) => (parseInt(v || '0') || 0) > 0).map(([k, v]) => `${k} ${fmt(parseInt(v || '0') || 0)}`).join(' + ')
    : metodoPago
  const pagoValido = !esPagoMixto ? !!metodoPago : total > 0 && montoMixto === total

  const productosPorBusqueda = menu.filter(p => {
    const enBusq = busqueda === '' || p.nombre.toLowerCase().includes(busqueda.toLowerCase())
    return enBusq
  })
  const productosFiltradosPorCategoria = productosPorBusqueda.filter(p => {
    return normalizarTexto(p.categoria) === normalizarTexto(categoriaActiva)
  })
  const productosFiltrados = productosFiltradosPorCategoria.length > 0 || busqueda
    ? productosFiltradosPorCategoria
    : productosFiltradosPorCategoria

  function mostrarMensaje(txt: string, tipo: 'ok' | 'err') {
    setMensaje({ txt, tipo })
    setTimeout(() => setMensaje(null), 3500)
  }

  async function cargarComandaParaEditar(id: string, menuActual: Producto[] = menu) {
    try {
      const empresaId = await getEmpresaIdActual()
      if (!empresaId) throw new Error('No hay empresa activa en la sesión')

      const { data, error } = await supabase
        .from('ventas')
        .select('*')
        .eq('empresa_id', empresaId)
        .eq('id', id)
        .single()
      if (error) throw error
      if (!data) return

      setVentaId(data.id)
      setMesa(data.mesa || 'Mesa 1')
      setMesero(data.mesero || '')
      setPersonas(data.personas || 2)
      setNumeroComanda(data.numero ?? null)

      const itemsEditados = (data.items || []).map((it: any, idx: number) => {
        const prod = menuActual.find(p => p.nombre === it.nombre) || {
          id: 'editado-' + idx + '-' + Date.now(),
          nombre: it.nombre,
          precio: it.precio_unit || 0,
          categoria: 'Editado',
          ingredientes: it.ingredientes || ''
        }

        return {
          id: Date.now() + idx,
          producto: prod,
          cantidad: it.cantidad || 1,
          nota: it.nota || ''
        }
      })

      setItems(itemsEditados)
      setEnviada(true)
      setCobrada(data.estado_pago === 'pagado' || data.estado_pago === 'cortesia' || data.estado_pago === 'abonada' || data.estado_pago === 'consumo_personal')
      setTabMovil('comanda')
      mostrarMensaje('Comanda abierta para editar ✓', 'ok')
    } catch (e: unknown) {
      mostrarMensaje('Error al abrir comanda: ' + (e as Error).message, 'err')
    }
  }

  function agregarProducto(p: Producto) {
    setItems(prev => {
      const existe = prev.find(i => i.producto.id === p.id && i.nota === '')
      if (existe) return prev.map(i => i.producto.id === p.id && i.nota === '' ? { ...i, cantidad: i.cantidad + 1 } : i)
      return [...prev, { id: Date.now(), producto: p, cantidad: 1, nota: '' }]
    })
    setTabMovil('comanda')
  }

  function cambiarCantidad(id: number, delta: number) {
    if (cobrada) { mostrarMensaje('No se puede modificar una comanda cobrada', 'err'); return }
    setItems(prev => prev.map(i => i.id === id ? { ...i, cantidad: Math.max(1, i.cantidad + delta) } : i))
  }

  function eliminarItem(id: number) {
    if (cobrada) { mostrarMensaje('No se puede eliminar productos de una comanda cobrada', 'err'); return }
    setItems(prev => prev.filter(i => i.id !== id))
  }

  function editarNota(id: number, nota: string) {
    setItems(prev => prev.map(i => i.id === id ? { ...i, nota } : i))
  }

  function seleccionarMetodoPago(m: string) {
    setMetodoPago(m)
    if (m !== 'Mixto') setPagosMixtos({ Efectivo: '', Débito: '', Transferencia: '', Crédito: '' })
  }

  function cambiarPagoMixto(tipo: 'Efectivo' | 'Débito' | 'Transferencia' | 'Crédito', valor: string) {
    setPagosMixtos(prev => ({ ...prev, [tipo]: valor.replace(/[^0-9]/g, '') }))
  }

  // PASO 1: Enviar a cocina — guarda sin pago, imprime comanda
  async function enviarACocina(): Promise<boolean> {
    if (items.length === 0) { mostrarMensaje('Agrega productos primero', 'err'); return false }
    const printWindow = typeof window !== 'undefined' ? window.open('about:blank', 'lf_print', 'width=360,height=220') : null

    const empresaId = await getEmpresaIdActual()
    if (!empresaId) { if (printWindow && !printWindow.closed) printWindow.close(); mostrarMensaje('No hay empresa activa en la sesión', 'err'); return false }

    if (enviada && ventaId) {
      setGuardando(true)
      try {
        const { error } = await supabase.from('ventas')
          .update({
            mesa,
            mesero: mesero || 'Caja',
            personas,
            total,
            items: items.map(i => ({
              nombre: i.producto.nombre,
              cantidad: i.cantidad,
              precio_unit: i.producto.precio,
              nota: i.nota,
              ingredientes: i.producto.ingredientes || ''
            }))
          })
          .eq('empresa_id', empresaId)
          .eq('id', ventaId)

        if (error) throw error

        mostrarMensaje('Comanda actualizada en cocina ✓', 'ok')
        imprimirComandaRaw(numeroComanda ?? 0, printWindow)
      } catch (e: unknown) {
        if (printWindow && !printWindow.closed) printWindow.close()
        mostrarMensaje('Error al actualizar: ' + (e as Error).message, 'err')
        setGuardando(false)
        return false
      }
      setGuardando(false)
      return true
    }

    // Antes de crear una comanda NUEVA: ¿quedó un pedido anterior sin confirmar? Se comprueba en el servidor; si no se puede confirmar, no se envía.
    try {
      if (await revisarPendientesInciertos(empresaId, false)) {
        if (printWindow && !printWindow.closed) printWindow.close()
        mostrarMensaje('Hay un pedido enviado sin confirmar. Compruébalo o descártalo (aviso rojo) antes de enviar otro', 'err')
        return false
      }
    } catch (e: unknown) {
      if (printWindow && !printWindow.closed) printWindow.close()
      mostrarMensaje('No se pudo comprobar el pedido anterior: ' + (e as Error).message, 'err')
      return false
    }
    setGuardando(true)
    try {
      await gestorComanda.iniciar()
      // La clave se guarda en el navegador ANTES de enviar: si se pierde la respuesta y se recarga, se recupera la misma comanda.
      const clave = gestorComanda.claveParaEnvio(empresaId, huellaComanda(mesa, items), { mesa, total })
      const fila = {
        empresa_id: empresaId,
        mesa, mesero: mesero || 'Caja', personas,
        metodo_pago: '', total,
        items: items.map(i => ({ nombre: i.producto.nombre, cantidad: i.cantidad, precio_unit: i.producto.precio, nota: i.nota, ingredientes: i.producto.ingredientes || '' })),
        estado: 'pendiente', created_at: new Date().toISOString()
      }
      // Busca primero por clave (respuesta perdida) y recupera ante 23505; el folio lo asigna la base.
      const { data, error } = await guardarComandaIdempotente(supabase, empresaId, clave, fila)
      if (error || !data) throw error || new Error('No se recibió la comanda')
      setVentaId(data.id)
      setNumeroComanda(data.numero)
      setEnviada(true)
      gestorComanda.cerrar()
      mostrarMensaje(`Comanda #${data.numero} enviada a cocina ✓`, 'ok')
      imprimirComandaRaw(data.numero, printWindow)
      setGuardando(false)
      return true
    } catch (e: unknown) {
      if (printWindow && !printWindow.closed) printWindow.close()
      mostrarMensaje('Error: ' + (e as Error).message, 'err')
    }
    setGuardando(false)
    return false
  }

  // PASO 2: Abrir modal de cobro
  // VENTA RÁPIDA: «Cobrar» envía la comanda a cocina si aún no se envió y abre las formas de pago (sin paso previo).
  async function abrirCobro() {
    if (cobrada || guardando) return
    if (items.length === 0) { mostrarMensaje('Agrega productos primero', 'err'); return }
    if (turnoAbierto === false) { mostrarMensaje('No hay turno abierto: ábrelo en «Cierre» para cobrar', 'err'); return }
    if (!enviada) {
      const ok = await enviarACocina()
      if (!ok) return
    }
    setModalCobro(true)
    cargarNombresTrabajadores()
  }

  // Nombres de trabajadores ya usados, para sugerirlos al registrar un consumo personal.
  async function cargarNombresTrabajadores() {
    try {
      const r = await fetch('/api/consumo-personal', { credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.ok && Array.isArray(j.nombres)) setNombresTrabajadores(j.nombres)
    } catch { /* sin sugerencias */ }
  }

  // Consumo de un trabajador: NO es un cobro. La venta queda registrada a su nombre y se le descuenta de su pago;
  // no suma a efectivo, débito ni transferencia, así que no cambia la caja (/api/consumo-personal → registrar_consumo_personal, migración 12).
  async function registrarConsumoPersonal() {
    const nombre = consumoTrabajador.trim()
    if (!ventaId) return
    if (!nombre) { mostrarMensaje('Escribe el nombre del trabajador', 'err'); return }
    if (!confirm(`¿Registrar ${fmt(total)} como consumo de ${nombre}?\nSe le descuenta de su pago y NO entra a la caja.`)) return
    setRegistrandoConsumo(true)
    try {
      const r = await fetch('/api/consumo-personal', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'registrar', venta_id: ventaId, trabajador: nombre }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) {
        mostrarMensaje(j?.error || 'No se pudo registrar el consumo', 'err')
        setRegistrandoConsumo(false)
        return
      }
      setCobrada(true)
      setModalCobro(false)
      setConsumoTrabajador('')
      window.dispatchEvent(new Event(EVENTO_CONSUMOS))
      mostrarMensaje(`Consumo de ${j.trabajador} registrado (${fmt(total)}). Se descuenta de su pago ✓`, 'ok')
    } catch {
      mostrarMensaje('Sin conexión con el servidor', 'err')
    }
    setRegistrandoConsumo(false)
  }

  // PASO 2 confirmado: actualiza en Supabase con pago y estado listo
  // Tocar una forma de pago (Efectivo, Débito, etc.) cobra al instante; «Mixto» sigue usando «Confirmar cobro».
  async function confirmarCobro(metodoDirecto?: string) {
    const metodoFinal = metodoDirecto ?? detalleMetodoPago
    if (!metodoDirecto && !pagoValido) {
      mostrarMensaje(esPagoMixto ? `Falta ${fmt(Math.max(restanteMixto, 0))}` : 'Selecciona método de pago', 'err')
      return
    }
    if (metodoDirecto && esCortesia(metodoDirecto) && !confirm(`¿Registrar ${fmt(total)} como cortesía (sin cobro)?`)) return
    const empresaId = await getEmpresaIdActual()
    if (!empresaId) { mostrarMensaje('No hay empresa activa en la sesión', 'err'); return }

    setCobrando(true)
    try {
      const { error } = await supabase.from('ventas')
        .update({ metodo_pago: metodoFinal, estado_pago: estadoPagoParaMetodo(metodoFinal), pagado_at: new Date().toISOString() })
        .eq('empresa_id', empresaId)
        .eq('id', ventaId)
      if (error) throw error
      setCobrada(true)
      setModalCobro(false)
      mostrarMensaje(`¡Cobro registrado (${metodoFinal})! ✓`, 'ok')
      programarNuevaVenta()
      // Guardar propina si se ingreso
      if (propinaMonto && parseInt(propinaMonto) > 0 && propinaEmpleado) {
        try {
          await supabase.from('propinas').insert({
            empresa_id: empresaId,
            empleado: propinaEmpleado,
            monto: parseInt(propinaMonto),
            metodo_pago: metodoDirecto || metodoPago || 'Efectivo',
            cajero: getSesion()?.nombre || 'Caja',
            venta_id: ventaId,
            notas: 'Cobro comanda #' + String(numeroComanda ?? 0).padStart(3,'0'),
            created_at: new Date().toISOString()
          })
        } catch(ep) { console.warn('Error propina:', ep) }
      }
    } catch (e: unknown) {
      if ((e as { code?: string }).code === 'P0413') setTurnoAbierto(false)
      mostrarMensaje('Error al cobrar: ' + (e as Error).message, 'err')
    }
    setCobrando(false)
  }

  // Abono: el cliente paga una parte ahora; el saldo queda por cobrar en «Por cobrar» (/api/abonos → registrar_abono, migración 11).
  async function registrarAbono() {
    const monto = parseInt(abonoMonto || '0') || 0
    if (!ventaId) return
    if (!abonoMedio) { mostrarMensaje('Elige con qué paga el abono', 'err'); return }
    if (monto <= 0 || monto >= total) { mostrarMensaje(`El abono debe ser mayor a $0 y menor al total (${fmt(total)})`, 'err'); return }
    setAbonando(true)
    try {
      const r = await fetch('/api/abonos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'abonar', venta_id: ventaId, monto, medio: abonoMedio, cliente: componerCliente(abonoCliente, abonoTelefono) || undefined }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) {
        if (j?.codigo === 'sin_turno') setTurnoAbierto(false)
        mostrarMensaje(j?.error || 'No se pudo registrar el abono', 'err')
        setAbonando(false)
        return
      }
      setCobrada(true)
      setModalCobro(false)
      setAbonoMonto(''); setAbonoMedio(''); setAbonoCliente(''); setAbonoTelefono('')
      mostrarMensaje(`Abono de ${fmt(monto)} registrado. Quedan ${fmt(j.saldo)} por cobrar en «Por cobrar» ✓`, 'ok')
    } catch {
      mostrarMensaje('Sin conexión con el servidor', 'err')
    }
    setAbonando(false)
  }

  // Tras cobrar, la caja queda lista para el siguiente cliente sin tocar «Nueva».
  function programarNuevaVenta() {
    setTimeout(() => limpiarComanda(), 1500)
  }

  function nuevaComanda() {
    if (items.length > 0 && !cobrada && !confirm('¿Limpiar comanda actual?')) return
    limpiarComanda()
  }

  function limpiarComanda() {
    setItems([])
    setBusqueda('')
    setMetodoPago('')
    setPagosMixtos({ Efectivo: '', Débito: '', Transferencia: '', Crédito: '' })
    setEnviada(false)
    setCobrada(false)
    setVentaId(null)
    setNumeroComanda(null)
    gestorComanda.cerrar() // «Comanda nueva»: la siguiente usa otra clave aunque lleve los mismos productos
    setModalCobro(false)
    setDisparoPoint(0)
    setTabMovil('menu')
    setPropinaMonto('')
    setPropinaEmpleado('')
  }

  function normalizarTexto(valor: string) {
    return valor
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
  }

  function unirCategorias(base: string[], extras: string[]) {
    const vistas = new Set<string>()
    const resultado: string[] = []

    for (const categoria of [...base, ...extras]) {
      if (esCategoriaSinCategoria(categoria)) continue
      const clave = normalizarTexto(categoria)
      if (vistas.has(clave)) continue
      vistas.add(clave)
      resultado.push(categoria)
    }

    return resultado
  }

  function esCategoriaSinCategoria(categoria?: string | null) {
    if (!categoria) return false
    return normalizarTexto(categoria) === 'sin categoria'
  }

  const inp: React.CSSProperties = { background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', padding: '8px 10px', fontFamily: 'var(--font)', fontSize: 13, outline: 'none', width: '100%' }
  const sel: React.CSSProperties = { ...inp }
  const qtyBtn: React.CSSProperties = { background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 5, color: 'var(--text)', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: 16, fontFamily: 'var(--font)', padding: 0 }

  const estadoBadge = cobrada
    ? { label: '✓ COBRADA', bg: 'var(--green)', color: 'var(--on-accent)' }
    : enviada ? { label: '🍳 EN COCINA', bg: 'var(--amber)', color: 'var(--on-accent)' }
    : null

  const panelMenuJSX = (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 80px', gap: 8, marginBottom: 8 }}>
          <div>
            <label style={{ fontSize: 10, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, display: 'block', marginBottom: 3 }}>Mesa</label>
            <select value={mesa} onChange={e => setMesa(e.target.value)} style={sel}>{mesas.map(m => <option key={m}>{m}</option>)}</select>
          </div>
          <div>
            <label style={{ fontSize: 10, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, display: 'block', marginBottom: 3 }}>Mesero</label>
            <input value={mesero} onChange={e => setMesero(e.target.value)} placeholder="Nombre..." style={inp} />
          </div>
          <div>
            <label style={{ fontSize: 10, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, display: 'block', marginBottom: 3 }}>Pax</label>
            <input type="number" value={personas} onChange={e => setPersonas(+e.target.value)} min={1} max={20} style={inp} />
          </div>
        </div>
        <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="🔍 Buscar producto..." style={{ ...inp, background: 'var(--surface)' }} />
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button onClick={() => window.location.href = '/cierre'} style={{ flex: 1, padding: '10px', borderRadius: 10, border: 'none', background: 'var(--gold)', color: 'var(--on-accent)', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)' }}>{esAdmin ? '🔒 Revisar cierre' : '🧾 Presentar arqueo'}</button>
          <button onClick={() => window.location.href = '/cierre'} style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--green)', background: 'transparent', color: 'var(--green)', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)' }}>🔓 Abrir Turno</button>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, padding: '10px 14px', overflowX: 'auto', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        {categorias.map(cat => (
          <button key={cat} onClick={() => setCategoriaActiva(cat)} style={{ padding: '8px 18px', borderRadius: 20, border: '1px solid ' + (cat === categoriaActiva ? 'var(--gold)' : 'var(--border)'), background: cat === categoriaActiva ? 'var(--gold)' : 'transparent', color: cat === categoriaActiva ? 'var(--on-accent)' : 'var(--muted)', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font)', whiteSpace: 'nowrap' }}>{cat}</button>
        ))}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8, alignContent: 'start' as const }}>
        {cargandoCatalogo ? (
          <div style={{ gridColumn: '1 / -1', color: 'var(--muted)', padding: 20, textAlign: 'center' }}>
            Cargando productos...
          </div>
        ) : productosFiltrados.length === 0 ? (
          <div style={{ gridColumn: '1 / -1', color: 'var(--muted)', padding: 20, textAlign: 'center' }}>
            No hay productos en esta categoria.
          </div>
        ) : productosFiltrados.map(p => (
          <button key={p.id} onClick={() => agregarProducto(p)} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: '14px', color: 'var(--text)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font)', minHeight: 80 }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8, lineHeight: 1.3 }}>{p.nombre}</div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 15, color: 'var(--gold)', fontWeight: 700 }}>{fmt(p.precio)}</div>
          </button>
        ))}
      </div>
    </div>
  )

  const panelComandaJSX = (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 12, background: 'var(--navy)', border: '1px solid var(--navy)' }}>
            <span style={{ fontSize: 20 }}>🧾</span>
            <span style={{ fontFamily: 'var(--display)', fontSize: 21, letterSpacing: 2.4, color: 'var(--on-navy)', fontWeight: 900 }}>
              COMANDA #{enviada && numeroComanda !== null ? String(numeroComanda).padStart(3,'0') : 'NUEVA'}
            </span>
          </div>
          {estadoBadge && <span style={{ fontSize: 11, background: estadoBadge.bg, color: estadoBadge.color, borderRadius: 8, padding: '2px 8px', fontWeight: 700 }}>{estadoBadge.label}</span>}
        </div>
        <button onClick={nuevaComanda} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px 14px', borderRadius: 12, background: 'var(--navy)', border: '1px solid var(--navy)', cursor: 'pointer', fontFamily: 'var(--font)' }}>
            <span style={{ fontSize: 20 }}>➕</span>
            <span style={{ fontFamily: 'var(--display)', fontSize: 21, letterSpacing: 2.4, color: 'var(--on-navy)', fontWeight: 900 }}>
              NUEVA
            </span>
          </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 0' }}>
        {items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '50px 20px', color: 'var(--muted)', fontSize: 14 }}>
            <div style={{ fontSize: 32, marginBottom: 8 }}>🍽️</div>Selecciona productos para agregarlos a la comanda
          </div>
        ) : items.map(item => (
          <div key={item.id} style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', opacity: enviada && !esAdmin ? 0.85 : 1 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text)', lineHeight: 1.25 }}>{item.producto.nombre}</div>
                {item.producto.ingredientes && (
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4, lineHeight: 1.35, whiteSpace: 'normal' }}>
                    {item.producto.ingredientes}
                  </div>
                )}
                <div style={{ fontFamily: 'var(--mono)', fontSize: 13, color: 'var(--gold)', marginTop: 5 }}>{fmt(item.producto.precio * item.cantidad)}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button onClick={() => cambiarCantidad(item.id, -1)} style={{ ...qtyBtn, opacity: enviada && !esAdmin ? 0.35 : 1, cursor: enviada && !esAdmin ? 'not-allowed' : 'pointer' }}>−</button>
                <span style={{ fontFamily: 'var(--mono)', fontSize: 14, width: 24, textAlign: 'center', fontWeight: 700 }}>{item.cantidad}</span>
                <button onClick={() => cambiarCantidad(item.id, +1)} style={{ ...qtyBtn, opacity: enviada && !esAdmin ? 0.35 : 1, cursor: enviada && !esAdmin ? 'not-allowed' : 'pointer' }}>+</button>
                <button onClick={() => eliminarItem(item.id)} style={{ ...qtyBtn, color: 'var(--red)', background: 'transparent', border: 'none', opacity: enviada && !esAdmin ? 0.35 : 1, cursor: enviada && !esAdmin ? 'not-allowed' : 'pointer' }}>✕</button>
              </div>
            </div>
            <input value={item.nota} onChange={e => editarNota(item.id, e.target.value)} placeholder="📝 Sin cebolla, sin salsa..." style={{ ...inp, fontSize: 12, marginTop: 6, background: 'var(--bg)', borderColor: item.nota ? 'var(--gold)' : 'var(--border)' }} />
          </div>
        ))}
      </div>

      {enviada && !cobrada && !esAdmin && <div style={{ margin: '0 14px 8px', padding: '8px 12px', background: 'var(--gold-bg)', border: '1px solid var(--gold)', borderRadius: 8, fontSize: 12, color: 'var(--gold)', textAlign: 'center' }}>🍳 En cocina — puedes editar y presionar Actualizar cocina</div>}
      {enviada && !cobrada && esAdmin && <div style={{ margin: '0 14px 8px', padding: '8px 12px', background: 'var(--green-bg)', border: '1px solid var(--green)', borderRadius: 8, fontSize: 12, color: 'var(--green)', textAlign: 'center' }}>🔄 Edita la comanda y actualiza cocina</div>}
      {cobrada && <div style={{ margin: '0 14px 8px', padding: '8px 12px', background: 'var(--green-bg)', border: '1px solid var(--green)', borderRadius: 8, fontSize: 12, color: 'var(--green)', textAlign: 'center' }}>✅ Cobrada — preparando la siguiente venta…</div>}

      <div className="no-print" style={{ padding: '12px 14px', borderTop: '1px solid var(--border)', background: 'var(--surface)', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--mono)', marginBottom: 4, fontSize: 13, color: 'var(--muted)' }}>
          <span>{totalItems} productos</span><span>{fmt(total)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 22, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--gold)', marginBottom: 14 }}>
          <span>TOTAL</span><span>{fmt(total)}</span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {/* PASO 1: Enviar a cocina */}
          <button onClick={enviarACocina} disabled={guardando || items.length === 0 || cobrada}
            style={{ flex: 1, minHeight: 58, padding: '14px 12px', borderRadius: 14, border: items.length === 0 || cobrada ? '1px solid var(--border-strong)' : '1px solid var(--gold)', background: items.length === 0 || cobrada ? 'var(--surface2)' : 'var(--gold)', color: items.length === 0 || cobrada ? 'var(--muted)' : 'var(--on-accent)', fontSize: 17, fontWeight: 900, cursor: items.length === 0 || cobrada ? 'not-allowed' : 'pointer', fontFamily: 'var(--font)', letterSpacing: .2 }}>
            {guardando ? '...' : enviada ? '🔄 Actualizar cocina' : '🖨 Cocina (cobrar después)'}
          </button>
          {/* PASO 2: Cobrar */}
          <button onClick={abrirCobro} disabled={items.length === 0 || cobrada || guardando}
            style={{ flex: 1.4, minHeight: 58, padding: '14px 12px', borderRadius: 14, border: items.length === 0 ? '1px solid var(--border-strong)' : '1px solid var(--green)', background: items.length === 0 ? 'var(--surface2)' : 'var(--green)', color: items.length === 0 ? 'var(--muted)' : 'var(--on-accent)', fontSize: 17, fontWeight: 900, cursor: items.length === 0 || cobrada ? 'not-allowed' : 'pointer', fontFamily: 'var(--font)', letterSpacing: .2 }}>
            {cobrada ? '✓ Cobrada' : `💳 Cobrar ${fmt(total)}`}
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <AuthGuard>
      <>
      {cajaAbierta === false && (
        <div style={{ minHeight: '100vh', background: 'var(--bg)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font)', padding: 24 }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🔴</div>
          <div style={{ fontFamily: 'var(--display)', fontSize: 24, letterSpacing: 3, color: 'var(--gold)', marginBottom: 8 }}>CAJA CERRADA</div>
          <div style={{ fontSize: 14, color: 'var(--muted)', textAlign: 'center', marginBottom: 32, maxWidth: 280 }}>No hay un turno abierto. Cuenta el fondo antes de abrir la caja.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%', maxWidth: 280 }}>
            <button onClick={() => window.location.href = '/cierre'} style={{ padding: '12px 24px', borderRadius: 10, border: 'none', background: 'var(--gold)', color: 'var(--on-accent)', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)' }}>🔓 Abrir caja</button>
            <button onClick={verificarApertura} style={{ padding: '10px 24px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--muted)', fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font)' }}>🔄 Verificar nuevamente</button>
            <button onClick={() => { localStorage.removeItem('lf_sesion'); window.location.href = '/login' }} style={{ padding: '10px 24px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--muted)', fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font)' }}>🚪 Cambiar usuario</button>
          </div>
        </div>
      )}
      {cajaAbierta === null && (
        <div style={{ minHeight: '100vh', background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)', fontFamily: 'var(--font)', fontSize: 14 }}>Verificando caja...</div>
      )}
      {cajaAbierta === true && <>

      {/* TICKET — sin método de pago, se imprime antes de cobrar */}
      <div id="ticket-print" style={{ display: 'none', background: 'white', color: 'black' }}>
        <div className="t-logo">{empresaNombre}</div>
        <div className="t-sub">MesaPOS</div>
        <div className="t-tipo">{mesa.toLowerCase().includes('llevar') ? 'PARA LLEVAR' : mesa.toLowerCase().includes('delivery') ? 'DELIVERY' : 'SERVIR EN MESA'}</div>
        <hr className="t-divider" />
        <div className="t-meta">
          <span><strong>COMANDA #{String(numeroComanda ?? 0).padStart(3, '0')}</strong></span>
          <span>{mesa}</span>
          <span>{new Date().toLocaleDateString('es-CL')} {new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <hr className="t-divider" />
        <table className="t-items">
          <thead><tr><th>Producto</th><th>C</th><th>$</th></tr></thead>
          <tbody>
            {items.map(i => (
              <tr key={i.id}>
                <td>
                  <strong>{i.producto.nombre}</strong>
                  {i.producto.ingredientes && <span className="nota">↳ {i.producto.ingredientes}</span>}
                  {i.nota && <span className="nota">↳ Nota: {i.nota}</span>}
                </td>
                <td>{i.cantidad}</td>
                <td>{fmt(i.cantidad * i.producto.precio)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="t-totales">
          <div className="t-fila grand"><span>TOTAL</span><span>{fmt(total)}</span></div>
        </div>
        <hr className="t-divider" />
        <div className="t-footer">¡Gracias por su visita! ❤️</div>
      </div>

      {/* HEADER */}
      <header className="no-print pos-header">
        <div className="pos-brand">
  <img
    src={empresaLogo}
    alt={empresaNombre}
    style={{
      width: 48,
      height: 48,
      objectFit: 'contain',
      borderRadius: 999,
      background: '#fff', border: '2px solid #fff'
    }}
  />
  <div className="pos-brand-copy">
    <span style={{ fontFamily: 'var(--display)', fontSize: 22, letterSpacing: 3, color: 'var(--on-navy)', fontWeight: 900 }}>
      {empresaNombre}
    </span>
    <span style={{ fontSize: 11, color: 'var(--on-navy-muted)', letterSpacing: 2, marginTop: 4 }}>
      POS · CAJA
    </span>
  </div>
</div>
        <nav className="pos-header-nav" aria-label="Navegación principal">
          {[['/', '🧾'], ['/cocina', '🍳'], ['/gastos', '💸'], ['/propinas', '💰'], ['/consumos', '🍽️'], ['/reportes', '📊']].map(([href, icon]) => (
            <a key={href} href={href} style={{ padding: '6px 10px', borderRadius: 8, background: href === '/' ? 'var(--gold)' : 'transparent', color: href === '/' ? 'var(--on-accent)' : 'var(--on-navy-muted)', fontSize: 14, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>{icon} {({'/':'Caja','/cocina':'Cocina','/gastos':'Gastos','/propinas':'Propinas','/consumos':'Consumos','/reportes':'Reportes'} as Record<string,string>)[href]}</a>
          ))}
          {esAdmin && <a href="/productos" style={{ padding: '6px 10px', borderRadius: 8, background: 'transparent', color: 'var(--on-navy-muted)', fontSize: 14, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>🏷️ Productos</a>}
          {esDueno && <a href="/prestamos" style={{ padding: '6px 10px', borderRadius: 8, background: 'transparent', color: 'var(--on-navy-muted)', fontSize: 14, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>🤝 Préstamos</a>}
          {esAdmin && <a href="/cierre" style={{ padding: '6px 10px', borderRadius: 8, background: 'transparent', color: '#86EFAC', fontSize: 14, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>🔓 Cierre</a>}
          {esDueno && <a href="/configuracion/mercadopago" title="Mercado Pago" style={{ padding: '6px 10px', borderRadius: 8, background: 'transparent', color: 'var(--muted)', fontSize: 14, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>💳 Mercado Pago</a>}
        </nav>
        <div className="pos-header-status">
          {mensaje && <span style={{ fontSize: 12, color: mensaje.tipo === 'ok' ? 'var(--green)' : 'var(--red)', background: 'var(--surface2)', padding: '3px 8px', borderRadius: 12, border: `1px solid ${mensaje.tipo === 'ok' ? 'var(--green)' : 'var(--red)'}` }}>{mensaje.txt}</span>}
          <AvisoConsumos />
          <AvisoPrestamos />
          <span className="pos-header-clock">{hora}</span>
          <SesionBar />
        </div>
      </header>
          {inciertas.length > 0 && (
            <div role="alert" className="pos-pedido-incierto no-print">
              <strong style={{ color: 'var(--red)' }}>Pedido enviado sin confirmar</strong>
              {inciertas.map(x => (
                <div key={x.tab} style={{ marginTop: 6 }}>
                  {x.mesa ? `${x.mesa}` : 'Un pedido'}{x.total != null ? ` · $${Math.round(x.total).toLocaleString('es-CL')}` : ''}: no se pudo comprobar si llegó a cocina. Revisa Cocina; no envíes otro igual hasta resolverlo.
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                    <button onClick={async () => { const id = await getEmpresaIdActual(); if (id) await revisarPendientesInciertos(id, true, menu) }} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)', cursor: 'pointer' }}>Comprobar de nuevo</button>
                    <button onClick={() => { if (confirm('¿Confirmas que ese pedido NO está en Cocina? Se descarta y podrás enviar.')) { gestorComanda.descartar(x.tab); setInciertas(prev => prev.filter(y => y.tab !== x.tab)) } }} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--red)', background: 'transparent', color: 'var(--red)', cursor: 'pointer' }}>No se guardó: descartar</button>
                  </div>
                </div>
              ))}
            </div>
          )}
      <AvisoArriendo />
      {turnoAbierto === false && (
        <div role="alert" style={{ background: 'var(--red)', color: '#fff', padding: '8px 14px', fontSize: 14, fontWeight: 600, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>Sin turno abierto: no se puede cobrar (sí puedes tomar comandas).</span>
          <a href="/cierre" style={{ color: '#fff', textDecoration: 'underline' }}>Abrir turno</a>
        </div>
      )}

      {/* DESKTOP */}
      <div className="no-print desktop-layout" style={{ display: 'none' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', height: 'calc(100dvh - var(--pos-header-height))', overflow: 'hidden' }}>
          <div style={{ borderRight: '1px solid var(--border)', overflow: 'hidden' }}>{panelMenuJSX}</div>
          <div style={{ overflow: 'hidden' }}>{panelComandaJSX}</div>
        </div>
      </div>

      {/* MOBILE */}
      <div className="no-print mobile-layout" style={{ display: 'none' }}>
        <div style={{ display: 'flex', background: 'var(--surface)', borderBottom: '1px solid var(--border)', position: 'sticky', top: 'var(--pos-header-height)', zIndex: 99 }}>
          <button onClick={() => setTabMovil('menu')} style={{ flex: 1, padding: '12px', border: 'none', background: 'transparent', color: tabMovil === 'menu' ? 'var(--gold)' : 'var(--muted)', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)', borderBottom: tabMovil === 'menu' ? '2px solid var(--gold)' : '2px solid transparent' }}>🍽️ Menú</button>
          <button onClick={() => setTabMovil('comanda')} style={{ flex: 1, padding: '12px', border: 'none', background: 'transparent', color: tabMovil === 'comanda' ? 'var(--gold)' : 'var(--muted)', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)', borderBottom: tabMovil === 'comanda' ? '2px solid var(--gold)' : '2px solid transparent', position: 'relative' }}>
            🧾 Comanda {totalItems > 0 && <span style={{ background: enviada ? (cobrada ? 'var(--green)' : 'var(--amber)') : 'var(--gold)', color: 'var(--on-accent)', borderRadius: 10, fontSize: 11, fontWeight: 700, padding: '1px 6px', marginLeft: 4 }}>{totalItems}</span>}
          </button>
        </div>
        <div style={{ height: 'calc(100dvh - var(--pos-header-height) - 52px)', overflow: 'hidden' }}>
          {tabMovil === 'menu' ? panelMenuJSX : panelComandaJSX}
        </div>
      </div>

      {/* MODAL COBRO */}
      {modalCobro && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(11,37,69,0.65)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24, width: '100%', maxWidth: 400, fontFamily: 'var(--font)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <div>
                <div style={{ fontFamily: 'var(--display)', fontSize: 16, letterSpacing: 2, color: 'var(--gold)' }}>COBRAR</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{mesa} · Comanda #{String(numeroComanda ?? 0).padStart(3,'0')}</div>
              </div>
              <button onClick={() => setModalCobro(false)} style={{ background: 'transparent', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--muted)', fontSize: 18, width: 32, height: 32, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
            </div>
            <div style={{ background: 'var(--bg)', borderRadius: 10, padding: '12px 16px', marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>Total a cobrar</span>
              <span style={{ fontFamily: 'var(--mono)', fontSize: 26, fontWeight: 700, color: 'var(--gold)' }}>{fmt(total)}</span>
            </div>
            <div style={{ marginBottom: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg)' }}>
              <label style={{ fontSize: 10, color: 'var(--muted)', letterSpacing: 1, textTransform: 'uppercase' as const, display: 'block', marginBottom: 8 }}>
                Propina para {getSesion()?.nombre || 'cajera'} (opcional)
              </label>
              <input type="number" value={propinaMonto}
                onChange={e => { setPropinaMonto(e.target.value); setPropinaEmpleado(getSesion()?.nombre || 'Cajera') }}
                placeholder="Monto propina..."
                style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', padding: '8px 10px', fontFamily: 'var(--font)', fontSize: 13, outline: 'none', width: '100%' }} />
              {propinaMonto && parseInt(propinaMonto) > 0 && (
                <div style={{ marginTop: 8, fontSize: 12, color: 'var(--green)' }}>
                  Propina registrada: ${parseInt(propinaMonto).toLocaleString('es-CL')}
                </div>
              )}
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 10, color: metodoPago ? 'var(--muted)' : 'var(--gold)', letterSpacing: 1, textTransform: 'uppercase' as const, display: 'block', marginBottom: 8, fontWeight: metodoPago ? 400 : 700 }}>
                Toca la forma de pago (Débito y Crédito se cobran en el Point)
              </label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[...metodosPago, 'Mixto'].map(m => (
                  <button key={m} disabled={cobrando} onClick={() => { seleccionarMetodoPago(m); if (/^(d[eé]bito|cr[eé]dito)$/i.test(m.trim())) setDisparoPoint(n => n + 1); else if (m !== 'Mixto') confirmarCobro(m) }} style={{ padding: '14px 18px', flex: '1 1 40%', borderRadius: 12, border: '1px solid ' + (m === metodoPago ? 'var(--gold)' : 'var(--border)'), background: m === metodoPago ? 'var(--gold)' : 'var(--surface2)', color: m === metodoPago ? 'var(--on-accent)' : 'var(--text)', fontSize: 16, fontWeight: 800, cursor: 'pointer', fontFamily: 'var(--font)' }}>{m}</button>
                ))}
              </div>
            </div>
            {esPagoMixto && (
              <div style={{ marginBottom: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {(['Débito', 'Efectivo', 'Transferencia', 'Crédito'] as const).map(tipo => (
                    <div key={tipo}>
                      <label style={{ fontSize: 10, color: 'var(--muted)', display: 'block', marginBottom: 3 }}>{tipo}</label>
                      <input inputMode="numeric" value={pagosMixtos[tipo]} onChange={e => cambiarPagoMixto(tipo, e.target.value)} placeholder="0" style={inp} />
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 8, fontSize: 12, fontFamily: 'var(--mono)', color: restanteMixto === 0 ? 'var(--green)' : restanteMixto < 0 ? 'var(--red)' : 'var(--gold)' }}>
                  Pagado: {fmt(montoMixto)} · {restanteMixto === 0 ? 'Pago completo ✓' : restanteMixto > 0 ? `Falta: ${fmt(restanteMixto)}` : `Sobra: ${fmt(Math.abs(restanteMixto))}`}
                </div>
              </div>
            )}
            {ventaId && total > 0 && (
              <div style={{ marginBottom: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg)' }}>
                <BotonCobrarPoint
                  ventaId={ventaId}
                  monto={total}
                  disparo={disparoPoint}
                  onPagado={async () => {
                    const empresaId = await getEmpresaIdActual()
                    if (empresaId && propinaMonto && parseInt(propinaMonto) > 0 && propinaEmpleado) {
                      try {
                        await supabase.from('propinas').insert({
                          empresa_id: empresaId, empleado: propinaEmpleado, monto: parseInt(propinaMonto),
                          metodo_pago: 'Point', cajero: getSesion()?.nombre || 'Caja', venta_id: ventaId,
                          notas: 'Cobro comanda #' + String(numeroComanda ?? 0).padStart(3,'0'),
                          created_at: new Date().toISOString()
                        })
                      } catch(ep) { console.warn('Error propina:', ep) }
                    }
                    setCobrada(true)
                    setModalCobro(false)
                    mostrarMensaje('¡Pago con Point aprobado! ✓', 'ok')
                    programarNuevaVenta()
                  }}
                />
              </div>
            )}
            <details style={{ marginBottom: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg)' }}>
              <summary style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold)', cursor: 'pointer' }}>Pagar solo una parte (abono)</summary>
              <div style={{ marginTop: 10 }}>
                <input inputMode="numeric" value={abonoMonto} onChange={e => setAbonoMonto(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Monto del abono" style={inp} />
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>
                  {([['efectivo', 'Efectivo'], ['debito', 'Débito'], ['transferencia', 'Transferencia'], ['credito', 'Crédito']] as const).map(([id, label]) => (
                    <button key={id} onClick={() => setAbonoMedio(id)} style={{ padding: '6px 12px', borderRadius: 20, border: '1px solid ' + (abonoMedio === id ? 'var(--gold)' : 'var(--border)'), background: abonoMedio === id ? 'var(--gold)' : 'var(--surface2)', color: abonoMedio === id ? 'var(--on-accent)' : 'var(--muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font)' }}>{label}</button>
                  ))}
                </div>
                <input value={abonoCliente} onChange={e => setAbonoCliente(e.target.value)} maxLength={50} placeholder="Nombre del cliente" style={inp} />
                <input value={abonoTelefono} onChange={e => setAbonoTelefono(e.target.value)} maxLength={20} inputMode="tel" placeholder="Teléfono (opcional)" style={{ ...inp, marginTop: 8 }} />
                {(parseInt(abonoMonto || '0') || 0) > 0 && (parseInt(abonoMonto || '0') || 0) < total && (
                  <div style={{ marginTop: 8, fontSize: 12, fontFamily: 'var(--mono)', color: 'var(--gold)' }}>Saldo por cobrar: {fmt(total - (parseInt(abonoMonto || '0') || 0))}</div>
                )}
                <button onClick={registrarAbono} disabled={abonando}
                  style={{ width: '100%', marginTop: 10, padding: 11, borderRadius: 10, border: 'none', background: 'var(--gold)', color: 'var(--on-accent)', fontSize: 13, fontWeight: 700, cursor: abonando ? 'not-allowed' : 'pointer', fontFamily: 'var(--font)', opacity: abonando ? 0.6 : 1 }}>
                  {abonando ? 'Registrando...' : 'Registrar abono'}
                </button>
              </div>
            </details>
            <details style={{ marginBottom: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg)' }}>
              <summary style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold)', cursor: 'pointer' }}>Consumo de trabajador (se descuenta de su pago)</summary>
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>No es un cobro: no entra a la caja. Queda anotado a nombre del trabajador para descontárselo al pagarle.</div>
                <input list="lista-trabajadores" value={consumoTrabajador} onChange={e => setConsumoTrabajador(e.target.value)} maxLength={60} placeholder="Nombre del trabajador" style={inp} />
                <datalist id="lista-trabajadores">{nombresTrabajadores.map(n => <option key={n} value={n} />)}</datalist>
                <button onClick={registrarConsumoPersonal} disabled={registrandoConsumo || !consumoTrabajador.trim()}
                  style={{ width: '100%', marginTop: 10, padding: 11, borderRadius: 10, border: 'none', background: consumoTrabajador.trim() ? 'var(--gold)' : 'var(--surface2)', color: consumoTrabajador.trim() ? 'var(--on-accent)' : 'var(--muted)', fontSize: 13, fontWeight: 700, cursor: registrandoConsumo || !consumoTrabajador.trim() ? 'not-allowed' : 'pointer', fontFamily: 'var(--font)', opacity: registrandoConsumo ? 0.6 : 1 }}>
                  {registrandoConsumo ? 'Registrando...' : `Anotar ${fmt(total)} a este trabajador`}
                </button>
              </div>
            </details>
            {esPagoMixto && <button onClick={() => confirmarCobro()} disabled={cobrando || !pagoValido}
              style={{ width: '100%', padding: '14px', borderRadius: 10, border: 'none', background: pagoValido ? 'var(--green)' : 'var(--surface2)', color: pagoValido ? 'var(--on-accent)' : 'var(--muted)', fontSize: 15, fontWeight: 700, cursor: pagoValido ? 'pointer' : 'not-allowed', fontFamily: 'var(--font)', opacity: pagoValido ? 1 : 0.5 }}>
              {cobrando ? 'Registrando...' : `✓ Confirmar cobro ${fmt(total)}`}
            </button>}
          </div>
        </div>
      )}

      <style>{`
        @media print { body * { visibility: hidden; } #ticket-print, #ticket-print * { visibility: visible; } #ticket-print { position: fixed; top: 0; left: 0; width: 100%; background: white; } }
        @media (min-width: 768px) { .desktop-layout { display: block !important; } .mobile-layout { display: none !important; } }
        @media (max-width: 767px) { .mobile-layout { display: block !important; } .desktop-layout { display: none !important; } }
      `}</style>
      </>}
      </>
    </AuthGuard>
  )
}
