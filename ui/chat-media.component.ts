import { Component, Input } from '@angular/core';
import type { ChatAttachment } from '../backend/src/modules/conversations/contracts';

@Component({
  selector:'app-chat-media',standalone:true,
  template:`
    <div class="media-gallery" role="list" aria-label="Ảnh và video thực tế">
      @for(file of attachments;track file.id){
        <figure role="listitem" [attr.data-media-id]="file.id">
          @if(file.kind==='image'){
            <a [href]="file.url" target="_blank" rel="noopener noreferrer" [attr.aria-label]="'Mở ảnh '+file.name">
              <img [src]="file.url" [alt]="file.name" loading="lazy" decoding="async">
            </a>
          }@else{
            <video [src]="file.url" controls preload="none" playsinline [attr.aria-label]="file.name">
              <a [href]="file.url" target="_blank" rel="noopener noreferrer">Mở video {{file.name}}</a>
            </video>
          }
          <figcaption><a [href]="file.url" target="_blank" rel="noopener noreferrer">{{file.name}}</a></figcaption>
        </figure>
      }
    </div>`,
  styles:[`
    :host{display:block;max-width:30rem;width:100%;margin-top:.5rem}
    .media-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:.6rem}
    figure{margin:0;min-width:0;overflow:hidden;border:1px solid var(--ui-hairline);border-radius:.65rem;background:var(--ui-canvas)}
    img,video{display:block;width:100%;aspect-ratio:4/3;object-fit:contain;background:var(--ui-canvas-soft)}
    video{aspect-ratio:16/9}
    figcaption{padding:.4rem .55rem;overflow-wrap:anywhere;font-size:.75rem;line-height:1.4}
    a{color:var(--ui-link)}a:focus-visible,video:focus-visible{outline:3px solid var(--ui-primary);outline-offset:2px}
  `],
})
export class ChatMediaComponent {
  @Input() attachments:readonly ChatAttachment[]=[];
}
