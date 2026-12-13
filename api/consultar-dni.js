// Función de servidor (Vercel). La API key del proveedor vive SOLO aquí, en la variable
// de entorno ENDPOINT_PE_TOKEN (o CONSULTASPERU_TOKEN como respaldo); el navegador nunca la ve.
const URL_ENDPOINT_PE = 'https://api.endpoint.pe/v1/dni'
const URL_CONSULTAS_PERU = 'https://api.consultasperu.com/api/v1/query'

function configSupabase() {
  return {
    url: process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
    anon: process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY,
  }
}

async function sesionValida(authHeader) {
  const { url, anon } = configSupabase()
  if (!authHeader?.startsWith('Bearer ')) return false
  const r = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: authHeader },
  })
  return r.ok
}

async function consultarConEndpointPe(dni, token) {
  const r = await fetch(`${URL_ENDPOINT_PE}/${dni}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  })
  const json = await r.json().catch(() => null)
  if (r.status === 404 || json?.message?.toLowerCase?.().includes('no encontrado')) {
    return { status: 404, body: { error: 'No se encontraron datos para ese DNI' } }
  }
  if (!r.ok || !json?.success) {
    const detalle = json?.message || json?.error || `HTTP ${r.status}`
    return {
      status: 502,
      body: {
        error: `El proveedor no pudo atender la consulta (${detalle})`,
        statusProveedor: r.status,
      },
    }
  }
  const d = json.data || {}
  const apellidos = [d.apellido_paterno, d.apellido_materno].filter(Boolean).join(' ').trim()
  return {
    status: 200,
    body: {
      dni: d.dni || dni,
      apellidos,
      nombres: d.nombres || '',
      completo: d.nombre_completo || '',
    },
  }
}

async function consultarConConsultasPeru(dni, token) {
  const r = await fetch(URL_CONSULTAS_PERU, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, type_document: 'dni', document_number: dni }),
  })
  const json = await r.json().catch(() => null)
  if (r.status === 404 || json?.message === 'No data found') {
    return { status: 404, body: { error: 'No se encontraron datos para ese DNI' } }
  }
  if (!r.ok || !json?.success) {
    const detalle = json?.message || json?.error || `HTTP ${r.status}`
    return {
      status: 502,
      body: {
        error: `El proveedor no pudo atender la consulta (${detalle})`,
        statusProveedor: r.status,
      },
    }
  }
  const d = json.data || {}
  return {
    status: 200,
    body: {
      dni: d.number || dni,
      apellidos: d.surname || '',
      nombres: d.name || '',
      completo: d.full_name || '',
    },
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' })

  const cfg = configSupabase()
  if (!cfg.url || !cfg.anon) {
    return res.status(500).json({ error: 'Faltan VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY en este entorno de Vercel' })
  }

  // Solo usuarios con sesión iniciada en el sistema pueden gastar la cuota del proveedor.
  if (!(await sesionValida(req.headers.authorization))) {
    return res.status(401).json({ error: 'Sesión no válida' })
  }

  const endpointPeToken = process.env.ENDPOINT_PE_TOKEN
  const consultasPeruToken = process.env.CONSULTASPERU_TOKEN
  if (!endpointPeToken && !consultasPeruToken) {
    return res.status(500).json({ error: 'Falta configurar ENDPOINT_PE_TOKEN' })
  }

  const dni = String(req.body?.dni ?? '').trim()
  if (!/^\d{8}$/.test(dni)) return res.status(400).json({ error: 'El DNI debe tener 8 dígitos' })

  try {
    const resultado = endpointPeToken
      ? await consultarConEndpointPe(dni, endpointPeToken)
      : await consultarConConsultasPeru(dni, consultasPeruToken)

    return res.status(resultado.status).json(resultado.body)
  } catch {
    return res.status(502).json({ error: 'No se pudo contactar al proveedor' })
  }
}
