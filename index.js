const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { Pool } = require('pg');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: '*' }));
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

const ADMIN_EMAIL = 'melina.casagrande@baufest.com';
const ADMIN_PASSWORD = 'demo1234';

const PASOS_ONBOARDING_DEFAULT = [
  'datos_personales',
  'datos_facturacion',
  'datos_obra_social',
  'configuracion_equipo',
  'presentacion_equipo',
  'capacitacion_inicial',
];

function slugify(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-');
}

function generarToken(nombre, apellido) {
  return `${slugify(nombre)}-${slugify(apellido)}-${crypto.randomBytes(2).toString('hex')}`;
}

function calcularEstadoOnboarding(pasos) {
  const completados = pasos.filter((p) => p.completado).length;
  if (completados === 0) return 'pendiente';
  if (completados === pasos.length) return 'completado';
  return 'en progreso';
}

// Empleados de demo: se siembran en Postgres al iniciar y sirven de respaldo si la DB no responde.
const EMPLEADOS_SEED = [
  {
    id: 1,
    nombre: 'Valentina',
    apellido: 'Gómez',
    email: 'valentina.gomez@baufest.com',
    puesto: 'Analista de Sistemas',
    area: 'Tecnología',
    fechaIngreso: '2026-07-20',
    token: 'valentina-gomez',
    pasosOnboarding: [
      { paso: 'datos_personales', completado: true },
      { paso: 'datos_facturacion', completado: true },
      { paso: 'datos_obra_social', completado: true },
      { paso: 'configuracion_equipo', completado: true },
      { paso: 'presentacion_equipo', completado: false },
      { paso: 'capacitacion_inicial', completado: false },
    ],
    kitEstado: 'enviado',
  },
  {
    id: 2,
    nombre: 'Franco',
    apellido: 'Medina',
    email: 'franco.medina@baufest.com',
    puesto: 'Desarrollador Backend',
    area: 'Tecnología',
    fechaIngreso: '2026-06-15',
    token: 'franco-medina',
    pasosOnboarding: PASOS_ONBOARDING_DEFAULT.map((paso) => ({ paso, completado: false })),
    kitEstado: 'pendiente',
  },
  {
    id: 3,
    nombre: 'Lucía',
    apellido: 'Fernández',
    email: 'lucia.fernandez@baufest.com',
    puesto: 'HR Business Partner',
    area: 'Recursos Humanos',
    fechaIngreso: '2026-05-02',
    token: 'lucia-fernandez',
    pasosOnboarding: PASOS_ONBOARDING_DEFAULT.map((paso) => ({ paso, completado: true })),
    kitEstado: 'entregado',
  },
];

function empleadoDesdeFila(fila) {
  return {
    id: fila.id,
    nombre: fila.nombre,
    apellido: fila.apellido,
    email: fila.mail,
    telefono: fila.telefono,
    pecNombre: fila.pec_id,
    puesto: fila.rol,
    area: fila.area,
    fechaIngreso: fila.fecha_ingreso,
    token: fila.token_unico,
    estadoOnboarding: fila.estado_onboarding,
    pasosOnboarding: fila.pasos_onboarding,
    kitEstado: fila.kit,
    kitNombre: fila.kit_nombre,
    kitItems: fila.kit_items,
  };
}

async function inicializarBaseDeDatos() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS empleados (
      id SERIAL PRIMARY KEY,
      nombre TEXT NOT NULL,
      apellido TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      puesto TEXT,
      area TEXT,
      fecha_ingreso DATE,
      token TEXT UNIQUE NOT NULL,
      estado_onboarding TEXT DEFAULT 'pendiente',
      pasos_onboarding JSONB DEFAULT '[]',
      kit_estado TEXT DEFAULT 'pendiente',
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  const { rows: conteoRows } = await pool.query('SELECT COUNT(*) FROM empleados');
  const yaHayEmpleados = Number(conteoRows[0].count) > 0;

  if (yaHayEmpleados) {
    console.log('La tabla empleados ya tiene datos, se omite el seed inicial.');
  } else {
  for (const empleado of EMPLEADOS_SEED) {
    await pool.query(
      `INSERT INTO empleados (id, nombre, apellido, mail, rol, area, fecha_ingreso, token_unico, estado_onboarding, pasos_onboarding, kit)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (token_unico) DO NOTHING`,
      [
        empleado.id,
        empleado.nombre,
        empleado.apellido,
        empleado.email,
        empleado.puesto,
        empleado.area,
        empleado.fechaIngreso,
        empleado.token,
        calcularEstadoOnboarding(empleado.pasosOnboarding),
        JSON.stringify(empleado.pasosOnboarding),
        empleado.kitEstado,
      ]
    );
  }
  }

  await pool.query(`SELECT setval('empleados_id_seq', (SELECT MAX(id) FROM empleados))`);
}

function empleadosFallback() {
  return EMPLEADOS_SEED.map((empleado) => ({
    ...empleado,
    estadoOnboarding: calcularEstadoOnboarding(empleado.pasosOnboarding),
  }));
}

app.post('/auth/login', (req, res) => {
  const { email, password } = req.body;

  if (email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    const token = `demo-token-${crypto.randomBytes(16).toString('hex')}`;
    return res.json({
      success: true,
      token,
      user: { email: ADMIN_EMAIL, nombre: 'Melina Casagrande' },
    });
  }

  return res.status(401).json({ success: false, message: 'Credenciales inválidas' });
});

app.get('/empleados', async (req, res) => {
  try {
    const resultado = await pool.query('SELECT * FROM empleados ORDER BY id DESC');
    return res.json(resultado.rows.map(empleadoDesdeFila));
  } catch (error) {
    console.error('Error consultando empleados, usando datos de respaldo:', error.message);
    return res.json(empleadosFallback());
  }
});

app.get('/empleados/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const resultado = await pool.query('SELECT * FROM empleados WHERE id = $1', [id]);
    if (resultado.rows.length === 0) {
      return res.status(404).json({ message: 'Empleado no encontrado' });
    }
    return res.json(empleadoDesdeFila(resultado.rows[0]));
  } catch (error) {
    console.error('Error consultando empleado, usando datos de respaldo:', error.message);
    const empleado = empleadosFallback().find((e) => String(e.id) === String(id));
    if (!empleado) {
      return res.status(404).json({ message: 'Empleado no encontrado' });
    }
    return res.json(empleado);
  }
});

app.post('/empleados', async (req, res) => {
  const { nombre, apellido, email, puesto, area, fechaIngreso, telefono, pecNombre, kitNombre, kitItems } = req.body;

  if (!nombre || !apellido || !email) {
    return res.status(400).json({ message: 'nombre, apellido y email son obligatorios' });
  }

  const token = generarToken(nombre, apellido);
  const pasosOnboarding = PASOS_ONBOARDING_DEFAULT.map((paso) => ({ paso, completado: false }));

  try {
    const resultado = await pool.query(
      `INSERT INTO empleados (nombre, apellido, mail, telefono, rol, area, pec_id, fecha_ingreso, token_unico, estado_onboarding, pasos_onboarding, kit, kit_nombre, kit_items)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [nombre, apellido, email, telefono, puesto, area, pecNombre, fechaIngreso, token, 'pendiente', JSON.stringify(pasosOnboarding), 'pendiente', kitNombre, JSON.stringify(kitItems || [])]
    );

    const nuevoEmpleado = empleadoDesdeFila(resultado.rows[0]);

    console.log(`📧 [SIMULADO] Enviando mail de bienvenida a ${email} con link de onboarding: /onboarding/${token}`);

    return res.status(201).json({
      ...nuevoEmpleado,
      mailBienvenida: { enviado: true, destinatario: email },
    });
  } catch (error) {
    console.error('Error creando empleado:', error.message);
    return res.status(500).json({ message: 'No se pudo registrar el empleado' });
  }
});

app.get('/onboarding/:token', async (req, res) => {
  const { token } = req.params;

  try {
    const resultado = await pool.query('SELECT * FROM empleados WHERE token_unico = $1', [token]);
    if (resultado.rows.length === 0) {
      return res.status(404).json({ message: 'Onboarding no encontrado' });
    }
    return res.json(empleadoDesdeFila(resultado.rows[0]));
  } catch (error) {
    console.error('Error consultando onboarding, usando datos de respaldo:', error.message);
    const empleado = empleadosFallback().find((e) => e.token === token);
    if (!empleado) {
      return res.status(404).json({ message: 'Onboarding no encontrado' });
    }
    return res.json(empleado);
  }
});

app.put('/onboarding/:token/paso', async (req, res) => {
  const { token } = req.params;
  const { paso, completado } = req.body;

  if (!paso || typeof completado !== 'boolean') {
    return res.status(400).json({ message: 'paso (string) y completado (boolean) son obligatorios' });
  }

  try {
    const resultado = await pool.query('SELECT * FROM empleados WHERE token_unico = $1', [token]);
    if (resultado.rows.length === 0) {
      return res.status(404).json({ message: 'Onboarding no encontrado' });
    }

    const empleado = resultado.rows[0];
    const pasosActualizados = empleado.pasos_onboarding.map((p) =>
      p.paso === paso ? { ...p, completado } : p
    );
    const estadoOnboarding = calcularEstadoOnboarding(pasosActualizados);

    const actualizado = await pool.query(
      `UPDATE empleados SET pasos_onboarding = $1, estado_onboarding = $2 WHERE token_unico = $3 RETURNING *`,
      [JSON.stringify(pasosActualizados), estadoOnboarding, token]
    );

    return res.json(empleadoDesdeFila(actualizado.rows[0]));
  } catch (error) {
    console.error('Error actualizando paso de onboarding:', error.message);
    return res.status(500).json({ message: 'No se pudo actualizar el paso de onboarding' });
  }
});

app.put('/empleados/:id/kit', async (req, res) => {
  const { id } = req.params;
  const { estado } = req.body;

  if (!estado) {
    return res.status(400).json({ message: 'estado es obligatorio' });
  }

  try {
    const resultado = await pool.query(
      `UPDATE empleados SET kit = $1 WHERE id = $2 RETURNING *`,
      [estado, id]
    );

    if (resultado.rows.length === 0) {
      return res.status(404).json({ message: 'Empleado no encontrado' });
    }

    return res.json(empleadoDesdeFila(resultado.rows[0]));
  } catch (error) {
    console.error('Error actualizando kit de bienvenida:', error.message);
    return res.status(500).json({ message: 'No se pudo actualizar el kit de bienvenida' });
  }
});

app.post('/mail/bienvenida', (req, res) => {
  const { email, nombre } = req.body;

  console.log(`📧 [SIMULADO] Mail de bienvenida enviado a ${email || 'destinatario desconocido'}`);

  return res.json({
    success: true,
    message: 'Mail de bienvenida enviado correctamente',
    destinatario: email,
    nombre,
  });
});

app.post('/mail/recordatorio', (req, res) => {
  const { email, nombre } = req.body;

  console.log(`📧 [SIMULADO] Mail de recordatorio enviado a ${email || 'destinatario desconocido'}`);

  return res.json({
    success: true,
    message: 'Mail de recordatorio enviado correctamente',
    destinatario: email,
    nombre,
  });
});

app.get('/', (req, res) => {
  res.json({ message: 'API de onboarding de empleados de Baufest', status: 'ok' });
});

async function iniciarServidor() {
  try {
    await inicializarBaseDeDatos();
    console.log('Base de datos inicializada correctamente');
  } catch (error) {
    console.error('No se pudo inicializar la base de datos, se usarán datos de respaldo:', error.message);
  }

  app.listen(PORT, () => {
    console.log(`Servidor escuchando en el puerto ${PORT}`);
  });
}

iniciarServidor();
