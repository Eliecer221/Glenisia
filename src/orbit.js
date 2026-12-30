const MU = 398600.4418; // km^3/s^2
const EARTH_RADIUS = 6378.137; // km
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

const MIN_ALTITUDE = 300;
const MAX_ALTITUDE = 2000;
const MAX_SATELLITES = 8;

// Solo cálculos orbitales: no hay canal de comando hacia hardware real.
const ALLOWED_ACTIONS = new Set(['TELEMETRY_SYNC', 'ORBIT_CALIBRATION', 'PASS_WINDOW', 'POWER_ANALYSIS']);

const DEFAULT_STATION = { name: 'Caracas', lat: 10.4806, lon: -66.9036 };
const MIN_ELEVATION_DEG = 10;

function solveKepler(meanAnomaly, eccentricity) {
  let E = meanAnomaly;
  for (let i = 0; i < 8; i += 1) {
    const delta = (E - eccentricity * Math.sin(E) - meanAnomaly) / (1 - eccentricity * Math.cos(E));
    E -= delta;
    if (Math.abs(delta) < 1e-12) break;
  }
  return E;
}

function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

function gmstRad(date) {
  const d = julianDate(date) - 2451545.0;
  const deg = 280.46061837 + 360.98564736629 * d;
  return ((deg % 360) + 360) % 360 * DEG;
}

function sunUnitVector(date) {
  const d = julianDate(date) - 2451545.0;
  const meanLong = (280.460 + 0.9856474 * d) * DEG;
  const meanAnomaly = (357.528 + 0.9856003 * d) * DEG;
  const lambda = meanLong + 1.915 * DEG * Math.sin(meanAnomaly) + 0.020 * DEG * Math.sin(2 * meanAnomaly);
  const obliquity = (23.439 - 0.0000004 * d) * DEG;
  return {
    x: Math.cos(lambda),
    y: Math.cos(obliquity) * Math.sin(lambda),
    z: Math.sin(obliquity) * Math.sin(lambda),
  };
}

class Satellite {
  constructor({ name, altitudeKm, inclinationDeg = 97.6, raanDeg = 0, argPerigeeDeg = 0, meanAnomalyDeg = 0, epoch = new Date() }) {
    this.id = `sat-${Math.random().toString(36).slice(2, 10)}`;
    this.name = name;
    this.a = EARTH_RADIUS + altitudeKm;
    this.e = 0.0001;
    this.i = inclinationDeg * DEG;
    this.raan = raanDeg * DEG;
    this.argp = argPerigeeDeg * DEG;
    this.m0 = meanAnomalyDeg * DEG;
    this.epoch = epoch;
    this.createdAt = epoch.getTime();
    this.periodSec = 2 * Math.PI * Math.sqrt(this.a ** 3 / MU);
  }

  get altitudeKm() {
    return this.a - EARTH_RADIUS;
  }

  stateAt(date = new Date()) {
    const elapsed = (date.getTime() - this.epoch.getTime()) / 1000;
    const meanMotion = Math.sqrt(MU / this.a ** 3);
    let meanAnomaly = (this.m0 + meanMotion * elapsed) % (2 * Math.PI);
    if (meanAnomaly < 0) meanAnomaly += 2 * Math.PI;

    const E = solveKepler(meanAnomaly, this.e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);

    const xp = this.a * (cosE - this.e);
    const yp = this.a * Math.sqrt(1 - this.e ** 2) * sinE;

    const factor = Math.sqrt(MU * this.a) / (this.a * (1 - this.e * cosE));
    const vxp = -factor * sinE;
    const vyp = factor * Math.sqrt(1 - this.e ** 2) * cosE;

    const cosO = Math.cos(this.raan);
    const sinO = Math.sin(this.raan);
    const cosi = Math.cos(this.i);
    const sini = Math.sin(this.i);
    const cosw = Math.cos(this.argp);
    const sinw = Math.sin(this.argp);

    const rotate = (px, py) => ({
      x: (cosO * cosw - sinO * sinw * cosi) * px + (-cosO * sinw - sinO * cosw * cosi) * py,
      y: (sinO * cosw + cosO * sinw * cosi) * px + (-sinO * sinw + cosO * cosw * cosi) * py,
      z: sinw * sini * px + cosw * sini * py,
    });

    const position = rotate(xp, yp);
    const velocity = rotate(vxp, vyp);

    const r = Math.hypot(position.x, position.y, position.z);
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);

    const theta = gmstRad(date);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const ecef = {
      x: position.x * cosT + position.y * sinT,
      y: -position.x * sinT + position.y * cosT,
      z: position.z,
    };

    const lat = Math.atan2(ecef.z, Math.hypot(ecef.x, ecef.y)) * RAD;
    const lon = Math.atan2(ecef.y, ecef.x) * RAD;

    const sun = sunUnitVector(date);
    const alongSun = position.x * sun.x + position.y * sun.y + position.z * sun.z;
    const perp = Math.hypot(
      position.x - alongSun * sun.x,
      position.y - alongSun * sun.y,
      position.z - alongSun * sun.z,
    );
    const sunlit = !(alongSun < 0 && perp < EARTH_RADIUS);

    const hx = position.y * velocity.z - position.z * velocity.y;
    const hy = position.z * velocity.x - position.x * velocity.z;
    const hz = position.x * velocity.y - position.y * velocity.x;
    const hMag = Math.hypot(hx, hy, hz);
    const betaDeg = Math.asin((hx * sun.x + hy * sun.y + hz * sun.z) / hMag) * RAD;

    return {
      position: ecef,
      eci: position,
      r,
      speed,
      altitudeKm: r - EARTH_RADIUS,
      lat,
      lon,
      sunlit,
      betaDeg,
    };
  }

  summary(date = new Date()) {
    const state = this.stateAt(date);
    return {
      id: this.id,
      name: this.name,
      altitudeKm: Number(this.altitudeKm.toFixed(1)),
      inclinationDeg: Number((this.i * RAD).toFixed(1)),
      periodMin: Number((this.periodSec / 60).toFixed(1)),
      current: {
        altitudeKm: Number(state.altitudeKm.toFixed(1)),
        speedKmS: Number(state.speed.toFixed(3)),
        lat: Number(state.lat.toFixed(3)),
        lon: Number(state.lon.toFixed(3)),
        sunlit: state.sunlit,
        betaDeg: Number(state.betaDeg.toFixed(1)),
      },
      sunlit: state.sunlit,
      createdAt: this.createdAt,
    };
  }

  eclipseFraction() {
    const samples = 180;
    let dark = 0;
    const start = this.epoch.getTime();
    for (let k = 0; k < samples; k += 1) {
      const when = new Date(start + (k / samples) * this.periodSec * 1000);
      if (!this.stateAt(when).sunlit) dark += 1;
    }
    return dark / samples;
  }

  nextPass(station = DEFAULT_STATION, horizonHours = 12) {
    const stepSec = 20;
    const steps = Math.floor((horizonHours * 3600) / stepSec);
    const sinLat = Math.sin(station.lat * DEG);
    const cosLat = Math.cos(station.lat * DEG);
    const sinLon = Math.sin(station.lon * DEG);
    const cosLon = Math.cos(station.lon * DEG);
    const sx = EARTH_RADIUS * cosLat * cosLon;
    const sy = EARTH_RADIUS * cosLat * sinLon;
    const sz = EARTH_RADIUS * sinLat;

    let pass = null;
    const startMs = Date.now();

    for (let k = 0; k <= steps; k += 1) {
      const when = new Date(startMs + k * stepSec * 1000);
      const state = this.stateAt(when);
      const rx = state.position.x - sx;
      const ry = state.position.y - sy;
      const rz = state.position.z - sz;
      const east = -sinLon * rx + cosLon * ry;
      const north = -sinLat * cosLon * rx - sinLat * sinLon * ry + cosLat * rz;
      const up = cosLat * cosLon * rx + cosLat * sinLon * ry + sinLat * rz;
      const range = Math.hypot(rx, ry, rz);
      const elevation = Math.asin(up / range) * RAD;

      if (elevation >= MIN_ELEVATION_DEG) {
        if (!pass) pass = { start: when.getTime(), maxElevation: elevation, maxAt: when.getTime(), end: null };
        else if (elevation > pass.maxElevation) {
          pass.maxElevation = elevation;
          pass.maxAt = when.getTime();
        }
        pass.end = when.getTime();
      } else if (pass && pass.end) {
        break;
      }
    }

    if (!pass) return null;
    return {
      station: station.name,
      startAt: new Date(pass.start).toISOString(),
      maxElevationDeg: Number(pass.maxElevation.toFixed(1)),
      maxAt: new Date(pass.maxAt).toISOString(),
      endAt: new Date(pass.end).toISOString(),
      durationSec: Math.round((pass.end - pass.start) / 1000),
    };
  }
}

class OrbitConstellation {
  constructor({ station = DEFAULT_STATION } = {}) {
    this.station = station;
    this.satellites = new Map();
    this.log = [];
  }

  deploy({ name, altitudeKm, inclinationDeg = 97.6 } = {}) {
    if (this.satellites.size >= MAX_SATELLITES) {
      throw Object.assign(new Error(`Máximo ${MAX_SATELLITES} satélites en esta constelación.`), { status: 400 });
    }
    const altitude = Number(altitudeKm);
    if (!Number.isFinite(altitude) || altitude < MIN_ALTITUDE || altitude > MAX_ALTITUDE) {
      throw Object.assign(new Error(`La altitud debe estar entre ${MIN_ALTITUDE} y ${MAX_ALTITUDE} km.`), { status: 400 });
    }
    const inclination = Number(inclinationDeg);
    if (!Number.isFinite(inclination) || inclination < 0 || inclination > 180) {
      throw Object.assign(new Error('La inclinación debe estar entre 0 y 180 grados.'), { status: 400 });
    }

    const index = this.satellites.size + 1;
    const satellite = new Satellite({
      name: String(name || `Glenis-Eye-${index}`).trim().slice(0, 40) || `Glenis-Eye-${index}`,
      altitudeKm: altitude,
      inclinationDeg: inclination,
      raanDeg: (index * 37) % 360,
      meanAnomalyDeg: (index * 53) % 360,
    });

    this.satellites.set(satellite.id, satellite);
    this._record('DEPLOY', satellite.id, `Desplegado a ${altitude} km · inclinación ${inclination}°`);
    return satellite.summary();
  }

  list() {
    return [...this.satellites.values()].map((sat) => sat.summary());
  }

  get(id) {
    return this.satellites.get(id);
  }

  remove(id) {
    return this.satellites.delete(id);
  }

  command({ satId, action } = {}) {
    const satellite = this.satellites.get(satId);
    if (!satellite) {
      throw Object.assign(new Error('Satélite no encontrado.'), { status: 404 });
    }
    if (!ALLOWED_ACTIONS.has(action)) {
      this._record('DENIED', satId, `Acción rechazada: ${String(action).slice(0, 40)}`);
      throw Object.assign(
        new Error('Acción no permitida: esta constelación solo calcula órbita, paso y eclipses; no envía comandos a hardware.'),
        { status: 403 },
      );
    }

    const state = satellite.stateAt();

    if (action === 'TELEMETRY_SYNC') {
      const result = {
        action,
        message: 'Estado orbital recalculado desde los elementos actuales.',
        altitudeKm: Number(state.altitudeKm.toFixed(1)),
        speedKmS: Number(state.speed.toFixed(3)),
        lat: Number(state.lat.toFixed(3)),
        lon: Number(state.lon.toFixed(3)),
        sunlit: state.sunlit,
      };
      this._record('OK', satId, `Telemetría sincronizada · ${result.altitudeKm} km · ${result.speedKmS} km/s`);
      return result;
    }

    if (action === 'ORBIT_CALIBRATION') {
      const targetAltitude = satellite.altitudeKm;
      const currentSpeed = Math.sqrt(MU / satellite.a);
      const targetSpeed = Math.sqrt(MU / (EARTH_RADIUS + targetAltitude));
      const dv = Math.abs(targetSpeed - currentSpeed) * 1000;
      const result = {
        action,
        message: 'Órbita circular verificada con la ecuación vis-viva.',
        targetAltitudeKm: Number(targetAltitude.toFixed(1)),
        deltaVMmS: Number(dv.toFixed(2)),
        periodMin: Number((satellite.periodSec / 60).toFixed(2)),
      };
      this._record('OK', satId, `Calibración verificada · Δv ${result.deltaVMmS} mm/s`);
      return result;
    }

    if (action === 'PASS_WINDOW') {
      const pass = satellite.nextPass(this.station);
      const result = {
        action,
        station: this.station.name,
        pass,
        message: pass
          ? `Próximo paso sobre ${this.station.name}: elevación máxima ${pass.maxElevationDeg}°.`
          : `Sin pasos por encima de ${MIN_ELEVATION_DEG}° en las próximas 12 h.`,
      };
      this._record('OK', satId, result.message);
      return result;
    }

    const fraction = satellite.eclipseFraction();
    const darkMin = Number(((fraction * satellite.periodSec) / 60).toFixed(1));
    const result = {
      action,
      message: `Sombra ${(fraction * 100).toFixed(1)}% de la órbita (${darkMin} min sin sol).`,
      betaDeg: Number(state.betaDeg.toFixed(1)),
      eclipseFraction: Number(fraction.toFixed(3)),
      sunlitMinutesPerOrbit: Number(((1 - fraction) * satellite.periodSec / 60).toFixed(1)),
    };
    this._record('OK', satId, result.message);
    return result;
  }

  events(limit = 30) {
    return this.log.slice(0, limit);
  }

  _record(status, satId, detail) {
    const satellite = this.satellites.get(satId);
    this.log.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      status,
      satellite: satellite ? satellite.name : satId,
      detail,
    });
    if (this.log.length > 200) this.log.length = 200;
  }
}

module.exports = {
  OrbitConstellation,
  Satellite,
  DEFAULT_STATION,
  ALLOWED_ACTIONS,
  MIN_ALTITUDE,
  MAX_ALTITUDE,
  MAX_SATELLITES,
  EARTH_RADIUS,
  MU,
};
