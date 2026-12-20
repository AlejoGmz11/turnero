import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Cancha isométrica en 3D con CSS puro (sin librerías): césped a franjas, líneas, arcos, fichas de horario
 * flotando y una pelota que sube y baja. Es decorativa (`aria-hidden`) y se detiene con "reducir movimiento".
 */
@Component({
  selector: 'app-pitch-3d',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <div class="scene">
      <div class="stage">
        <div class="slab"></div>
        <div class="turf"></div>
        <div class="mid"></div>
        <div class="circle"></div>
        <div class="box top"></div>
        <div class="box bottom"></div>
        <div class="goal top"></div>
        <div class="goal bottom"></div>
        <div class="tile t1"><span>21:00</span></div>
        <div class="tile t2"><span>22:00</span></div>
        <div class="tile t3"><span>23:00</span></div>
        <div class="fl">
          <div class="shadow"></div>
          <div class="ball"></div>
        </div>
      </div>
      <div class="ticket">
        <div class="k">Reserva recibida</div>
        <div class="v">Cancha 2 · 21:00</div>
        <div class="s">Vie 18 de dic · 1 hora</div>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .scene { perspective: 1500px; height: 560px; position: relative; display: flex; align-items: center; justify-content: center; overflow: hidden; }
    .stage { position: relative; width: 290px; height: 450px; transform-style: preserve-3d; transform: rotateX(56deg) rotateZ(-36deg); animation: sway 14s ease-in-out infinite; }
    .stage > div { position: absolute; }
    .slab { inset: 0; background: #001d3d; transform: translateZ(-20px); box-shadow: 0 0 120px rgb(255 195 0 / 26%); }
    .turf { inset: 0; background: repeating-linear-gradient(0deg, #003566 0 45px, #00407a 45px 90px); border: 4px solid #ffd60a; }
    .mid { left: 0; right: 0; top: 50%; height: 4px; background: #ffd60a; transform: translateY(-2px); }
    .circle { left: 50%; top: 50%; width: 108px; height: 108px; margin: -54px 0 0 -54px; border: 4px solid #ffd60a; border-radius: 50%; }
    .box { left: 50%; width: 148px; height: 68px; margin-left: -74px; border: 4px solid #ffd60a; }
    .box.top { top: 0; border-top: 0; } .box.bottom { bottom: 0; border-bottom: 0; }
    .goal { left: 50%; width: 68px; height: 18px; margin-left: -34px; border: 4px solid #fff; background: rgb(255 255 255 / 14%); transform: translateZ(8px); }
    .goal.top { top: -14px; border-bottom: 0; } .goal.bottom { bottom: -14px; border-top: 0; }
    .tile { width: 110px; height: 56px; border-radius: 10px; display: grid; place-items: center; font-family: var(--display); font-weight: 800; font-size: 1.9rem; animation: hover 4s ease-in-out infinite; }
    .t1 { left: 16px; top: 82px; background: #ffc300; color: #000814; box-shadow: 0 14px 0 #7a5c00; }
    .t2 { right: 14px; top: 206px; background: #001d3d; color: #ffd60a; border: 3px solid #ffd60a; animation-delay: -1.4s; }
    .t3 { left: 28px; bottom: 90px; background: #003566; color: #fff; border: 3px solid #fff; animation-delay: -2.6s; }
    .fl { left: 50%; top: 50%; width: 0; height: 0; transform-style: preserve-3d; }
    .shadow { left: -30px; top: -14px; width: 60px; height: 28px; border-radius: 50%; background: rgb(0 0 0 / 40%); filter: blur(7px); position: absolute; }
    .ball { position: absolute; left: -34px; top: -34px; width: 68px; height: 68px; border-radius: 50%; background: radial-gradient(circle at 34% 28%, #fff 0 22%, #dfe7f2 38%, #8fa3bf 100%); box-shadow: inset -8px -10px 16px rgb(0 8 20 / 40%); animation: bob 3.2s ease-in-out infinite; }
    .ticket { position: absolute; right: 0; bottom: 24px; background: #fff; color: #000814; border-radius: 18px; padding: 14px 18px; width: 220px; box-shadow: 0 20px 50px rgb(0 0 0 / 60%); animation: tick 5s ease-in-out infinite; }
    .k { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.1em; color: #003566; text-transform: uppercase; }
    .v { font-family: var(--display); font-weight: 800; font-size: 1.8rem; text-transform: uppercase; line-height: 1; margin: 6px 0 4px; }
    .s { font-size: 0.85rem; color: #2b3a52; }
    @keyframes sway { 0%, 100% { transform: rotateX(56deg) rotateZ(-36deg); } 50% { transform: rotateX(50deg) rotateZ(-27deg); } }
    @keyframes bob { 0%, 100% { transform: translateZ(54px) rotateZ(36deg) rotateX(-56deg); } 50% { transform: translateZ(104px) rotateZ(36deg) rotateX(-56deg); } }
    @keyframes hover { 0%, 100% { transform: translateZ(46px); } 50% { transform: translateZ(78px); } }
    @keyframes tick { 0%, 100% { transform: rotate(-4deg) translateY(0); } 50% { transform: rotate(-4deg) translateY(-10px); } }
    @media (max-width: 700px) { .scene { height: 420px; } .stage { scale: 0.78; } .ticket { width: 190px; bottom: 6px; } }
    @media (prefers-reduced-motion: reduce) { .stage, .ball, .tile, .ticket { animation: none; } }
  `,
})
export class Pitch3d {}
