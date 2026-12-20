import { Pipe, type PipeTransform } from '@angular/core';
import { renderChatMarkdown } from './chat-markdown';

@Pipe({ name: 'chatMarkdown', standalone: true, pure: true })
export class ChatMarkdownPipe implements PipeTransform {
  transform(source: string): string {
    return renderChatMarkdown(source);
  }
}
