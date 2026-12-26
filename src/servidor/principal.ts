import { ejecutarAgente } from './agente'
import { arrancar } from './arranque'

/** Lo que abre npm start. */
export const empezar = () => arrancar({ datos: '.', web: 'dist/app', puerto: 4810, ejecutar: (p) => ejecutarAgente(p) })
