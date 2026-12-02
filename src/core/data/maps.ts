import type { Difficulty, DifficultyDef, MapDef, MapId } from '../types';

export const MAPS: Record<MapId, MapDef> = {
  neon_city: {
    id: 'neon_city',
    name: 'Neon City Street',
    roadHalfWidth: 1.6,
    path: [
      { x: -22, z: -14 },
      { x: -8, z: -14 },
      { x: -8, z: 2 },
      { x: 8, z: 2 },
      { x: 8, z: -10 },
      { x: 17, z: -10 },
      { x: 17, z: 12 },
      { x: 0, z: 12 },
      { x: 0, z: 19 },
    ],
    bounds: { x: -20, z: -19, w: 40, d: 38 },
    blocked: [
      { x: -3.5, z: 16.5, w: 7, d: 3.5 }, // ворота базы
      { x: -16, z: 6, w: 5, d: 5 }, // плаза
      { x: 10, z: 14, w: 5, d: 5 }, // киоск
    ],
    cameraTarget: { x: 0, z: 0 },
    cameraDistance: 34,
  },
  reactor_hq: {
    id: 'reactor_hq',
    name: 'Cameraman Reactor HQ',
    roadHalfWidth: 1.6,
    path: [
      { x: -22, z: 16 },
      { x: -14, z: 16 },
      { x: -14, z: 6 },
      { x: -4, z: 6 },
      { x: -4, z: 16 },
      { x: 6, z: 16 },
      { x: 6, z: -2 },
      { x: -8, z: -2 },
      { x: -8, z: -14 },
      { x: 4, z: -14 },
      { x: 4, z: -8 },
      { x: 14, z: -8 },
      { x: 14, z: 8 },
      { x: 21, z: 8 },
    ],
    bounds: { x: -22, z: -19, w: 44, d: 38 },
    blocked: [
      { x: -22, z: 13, w: 3, d: 6 }, // портал спавна
      { x: 19, z: 5, w: 3, d: 6 }, // база
      { x: -20, z: -12, w: 6, d: 6 }, // реактор A
      { x: 10, z: 10, w: 8, d: 6 }, // реактор B
      { x: 1, z: 5.9, w: 10, d: 2.2 }, // охлаждающий канал (мост на пути x=6)
    ],
    cameraTarget: { x: 0, z: 0 },
    cameraDistance: 38,
  },
};

export const MAP_IDS = Object.keys(MAPS) as MapId[];

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: { id: 'easy', name: 'Easy', waves: 15, hpMul: 0.8, startCash: 650, baseHp: 100, rewardMul: 1 },
  normal: { id: 'normal', name: 'Normal', waves: 25, hpMul: 1, startCash: 600, baseHp: 100, rewardMul: 1 },
  nightmare: { id: 'nightmare', name: 'Nightmare', waves: 35, hpMul: 1.5, startCash: 550, baseHp: 60, rewardMul: 1.15 },
  endless: { id: 'endless', name: 'Endless', waves: 0, hpMul: 1, startCash: 600, baseHp: 100, rewardMul: 1 },
};

/** Endless: награда в мета-валюте за каждые 5 волн. */
export const ENDLESS_REWARD_EVERY = 5;
export const ENDLESS_REWARD_COINS = 150;
export const ENDLESS_REWARD_GEMS = 10;
