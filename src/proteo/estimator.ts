/**
 * Estimador de orientación del torso a bordo (filtro complementario de Mahony).
 *
 * Solo usa la IMU con ruido (`ProteoState.imu`): integra el giróscopo y corrige la deriva con la
 * dirección de la gravedad que da el acelerómetro. Estima también el sesgo del giróscopo.
 *
 * - El cabeceo y el alabeo son observables (la gravedad los fija). La guiñada no: sin magnetómetro
 *   ni cámaras deriva despacio con el sesgo vertical del giróscopo. Para el equilibrio no hace falta.
 * - Al arrancar, quieto, promedia el giróscopo `calib` segundos: ese promedio es su sesgo (lo que
 *   hace cualquier robot al encenderse). Después, la integral sigue la deriva lenta del sesgo.
 * - Cuando el acelerómetro no mide solo gravedad (golpes, empujones: |f| lejos de g), se fía solo
 *   del giróscopo.
 */
import * as THREE from 'three';
import type { ImuReading } from './sim';
import type { Q, V3 } from './model';

const G = 9.81;

export class AttitudeEstimator {
  /** Orientación estimada del torso (cuaternión mundo ← torso). */
  readonly q = new THREE.Quaternion();
  /** Sesgo estimado del giróscopo (rad/s). */
  readonly bias = new THREE.Vector3();
  /** Velocidad angular corregida, en el marco del torso (rad/s). */
  readonly omega = new THREE.Vector3();
  private started = false;
  private calT = 0;
  private calSum = new THREE.Vector3();
  private calN = 0;

  constructor(
    /** Ganancia proporcional de la corrección con la gravedad (1/s). Baja: los vaivenes del cuerpo también aceleran. */
    readonly kp = 0.5,
    /** Ganancia integral (sigue la deriva del sesgo). */
    readonly ki = 0.05,
    /** Segundos de calibración del giróscopo al arrancar (quieto). */
    readonly calib = 0.5,
  ) {}

  /** Calibrando el giróscopo (los primeros `calib` segundos). */
  get calibrating() {
    return this.calT < this.calib;
  }

  /** Arranca con el cabeceo y el alabeo del acelerómetro (el robot quieto). */
  private init(a: V3) {
    const up = new THREE.Vector3(a.x, a.y, a.z).normalize();
    // Rotación que lleva el «arriba» medido (marco torso) al «arriba» del mundo.
    this.q.setFromUnitVectors(up, new THREE.Vector3(0, 1, 0));
    this.started = true;
  }

  update(imu: ImuReading, dt: number) {
    if (!this.started) return this.init(imu.accel);
    if (this.calT < this.calib) {
      this.calT += dt;
      this.calSum.add(new THREE.Vector3(imu.gyro.x, imu.gyro.y, imu.gyro.z));
      this.calN++;
      if (this.calT >= this.calib) this.bias.copy(this.calSum).divideScalar(this.calN);
    }
    const a = new THREE.Vector3(imu.accel.x, imu.accel.y, imu.accel.z);
    const err = new THREE.Vector3();
    const n = a.length();
    if (Math.abs(n - G) < 0.15 * G) {
      // «Arriba» del mundo visto desde el torso, según la estimación, frente al medido.
      const upEst = new THREE.Vector3(0, 1, 0).applyQuaternion(this.q.clone().invert());
      err.crossVectors(a.divideScalar(n), upEst);
      this.bias.addScaledVector(err, -this.ki * dt);
    }
    this.omega.set(imu.gyro.x, imu.gyro.y, imu.gyro.z).sub(this.bias).addScaledVector(err, this.kp);
    const ang = this.omega.length() * dt;
    if (ang > 0) {
      const dq = new THREE.Quaternion().setFromAxisAngle(this.omega.clone().normalize(), ang);
      this.q.multiply(dq).normalize();
    }
  }

  get attitude(): Q {
    return { x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w };
  }

  /** Inclinación (rad) entre el «arriba» del torso estimado y el de otra orientación (para pruebas). */
  tiltError(truth: Q) {
    const a = new THREE.Vector3(0, 1, 0).applyQuaternion(this.q);
    const b = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(truth.x, truth.y, truth.z, truth.w));
    return a.angleTo(b);
  }
}
