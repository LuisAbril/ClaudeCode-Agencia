/** Un error que se le enseña a Luis tal cual, con su código HTTP. */
export class Aviso extends Error {
  constructor(public estado: number, mensaje: string) {
    super(mensaje)
  }
}

export const codigo = (e: unknown) => (e as NodeJS.ErrnoException).code
