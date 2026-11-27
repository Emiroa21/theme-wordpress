/**
 * Cola serializada estricta: ejecuta una tarea cada vez, en orden de llegada.
 *
 * Es la única puerta a la instancia PHP. Peticiones HTTP, seed.php, sync-theme.php,
 * export-sql.php y copias pasan por aquí, así nunca hay dos escrituras simultáneas
 * en SQLite. Una tarea que falla no bloquea a las siguientes.
 */
export interface QueueSnapshot {
  active: string | null;
  pending: number;
}

export class SerialQueue {
  #tail: Promise<unknown> = Promise.resolve();
  #active: string | null = null;
  #pending = 0;

  run<T>(label: string, task: () => Promise<T>): Promise<T> {
    this.#pending += 1;
    const result = this.#tail.then(async () => {
      this.#pending -= 1;
      this.#active = label;
      try {
        return await task();
      } finally {
        this.#active = null;
      }
    });
    // La cola sigue aunque la tarea falle; el error lo recibe quien la encoló.
    this.#tail = result.catch(() => undefined);
    return result;
  }

  /** Espera a que terminen todas las tareas encoladas hasta ahora. */
  async idle(): Promise<void> {
    await this.#tail;
  }

  snapshot(): QueueSnapshot {
    return { active: this.#active, pending: this.#pending };
  }
}
