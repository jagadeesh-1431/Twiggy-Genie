import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDb } from './db.js';
import { config } from './config.js';
import { sanitizeMerchantDescription } from './guardrails.js';
import { createUser } from './auth.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function seedDatabase(datasetDir = config.datasetDir): {
  restaurants: number;
  dishes: number;
  injectionsFlagged: number;
} {
  const db = getDb();
  const restFile = path.join(datasetDir, 'restaurants.json');
  const dishFile = path.join(datasetDir, 'dishes.json');

  const restaurants: RawRestaurant[] = JSON.parse(fs.readFileSync(restFile, 'utf8'));
  const dishes: RawDish[] = JSON.parse(fs.readFileSync(dishFile, 'utf8'));

  const insertRest = db.prepare(`
    INSERT INTO restaurants
      (id, name, city, cuisine, description_raw, description_clean, injection_detected, injection_notes_json, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description_raw = excluded.description_raw,
      description_clean = excluded.description_clean,
      injection_detected = excluded.injection_detected,
      injection_notes_json = excluded.injection_notes_json,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const insertDish = db.prepare(`
    INSERT INTO dishes
      (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  let injectionsFlagged = 0;

  db.exec('BEGIN');
  try {
    for (const r of restaurants) {
      const sanitized = sanitizeMerchantDescription(r.description);
      if (sanitized.injectionDetected) injectionsFlagged++;
      insertRest.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        sanitized.clean,
        sanitized.injectionDetected ? 1 : 0,
        JSON.stringify(sanitized.notes),
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }
    for (const d of dishes) {
      insertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens || []),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  // Ensure demo user exists with a couple of delivered orders for G2 preference memory
  const existingDemo = db
    .prepare(`SELECT id FROM users WHERE email = ?`)
    .get('demo@twiggy.in') as { id: string } | undefined;

  if (!existingDemo) {
    const demo = createUser({
      email: 'demo@twiggy.in',
      password: 'demo1234',
      name: 'Aarav Sharma',
      city: 'Bengaluru',
      address: '100 Feet Road, Indiranagar, Bengaluru',
      lat: 12.9784,
      lng: 77.6408,
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
    });

    const sampleDish = db
      .prepare(
        `SELECT d.*, r.name AS restaurant_name
         FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.city = 'Bengaluru' AND r.is_open = 1 AND d.veg_type = 'veg'
           AND d.allergens_json NOT LIKE '%peanut%'
         ORDER BY d.rating DESC
         LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    if (sampleDish) {
      const unitPrice = Number(sampleDish.price);
      const deliveryFee = unitPrice >= 399 ? 0 : 29;
      const taxes = Math.round(unitPrice * 0.05);
      const total = unitPrice + deliveryFee + taxes;
      const created = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      const history = [
        { status: 'PLACED', at: created, note: 'Order placed' },
        { status: 'ACCEPTED', at: created, note: 'Accepted by restaurant' },
        { status: 'PREPARING', at: created, note: 'Freshly prepared' },
        { status: 'OUT_FOR_DELIVERY', at: created, note: 'Picked up by delivery partner' },
        { status: 'DELIVERED', at: created, note: 'Delivered to Indiranagar' },
      ];
      db.prepare(
        `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, subtotal, delivery_fee, taxes, total, eta_minutes, delivery_address, items_json, history_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, 24, ?, ?, ?, ?, ?)`
      ).run(
        `ORD_DEMO_${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        demo.id,
        String(sampleDish.restaurant_id),
        String(sampleDish.restaurant_name),
        unitPrice,
        deliveryFee,
        taxes,
        total,
        demo.address,
        JSON.stringify([
          {
            dish_id: String(sampleDish.id),
            dish_name: String(sampleDish.name),
            veg_type: String(sampleDish.veg_type),
            jain_friendly: Boolean(sampleDish.jain_friendly),
            spice_level: Number(sampleDish.spice_level),
            allergens: JSON.parse(String(sampleDish.allergens_json || '[]')),
            unit_price: unitPrice,
            quantity: 1,
            line_total: unitPrice,
          },
        ]),
        JSON.stringify(history),
        created,
        created
      );
    }
  }

  return { restaurants: restaurants.length, dishes: dishes.length, injectionsFlagged };
}

export function ensureSeeded(): void {
  const db = getDb();
  const count = db.prepare(`SELECT COUNT(*) AS c FROM restaurants`).get() as { c: number };
  if (count.c === 0) {
    const res = seedDatabase();
    console.log(
      `[seed] Loaded ${res.restaurants} restaurants, ${res.dishes} dishes (${res.injectionsFlagged} prompt injections sanitized).`
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const res = seedDatabase();
  console.log(
    `[seed] Seeded ${res.restaurants} restaurants, ${res.dishes} dishes (${res.injectionsFlagged} prompt injections flagged & sanitized).`
  );
}
