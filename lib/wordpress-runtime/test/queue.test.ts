import { describe, expect, it } from 'vitest';

import { SerialQueue } from '../src/queue.js';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('SerialQueue', () => {
  it('nunca ejecuta dos tareas a la vez y respeta el orden de llegada', async () => {
    const queue = new SerialQueue();
    let running = 0;
    let maxRunning = 0;
    const order: number[] = [];

    await Promise.all(
      [30, 5, 20, 1, 10].map((ms, index) =>
        queue.run(`t${index}`, async () => {
          running += 1;
          maxRunning = Math.max(maxRunning, running);
          await delay(ms);
          order.push(index);
          running -= 1;
        }),
      ),
    );

    expect(maxRunning).toBe(1);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it('una tarea que falla no bloquea a las siguientes', async () => {
    const queue = new SerialQueue();
    const failing = queue.run('falla', async () => {
      throw new Error('boom');
    });
    const next = queue.run('sigue', async () => 'ok');
    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  it('informa de la tarea activa y las pendientes', async () => {
    const queue = new SerialQueue();
    let release!: () => void;
    const first = queue.run('larga', () => new Promise<void>((resolve) => (release = resolve)));
    const second = queue.run('espera', async () => undefined);
    await delay(0);
    expect(queue.snapshot()).toEqual({ active: 'larga', pending: 1 });
    release();
    await Promise.all([first, second]);
    expect(queue.snapshot()).toEqual({ active: null, pending: 0 });
  });
});
