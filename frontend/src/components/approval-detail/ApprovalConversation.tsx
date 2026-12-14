import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import type { ApprovalComment } from '@/lib/api';
import { SendAnimatedIcon } from '@/components/motion';
import { CountTick, PresenceSlide } from '@/components/motion/MotionPrimitives';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MOTION_DURATION, MOTION_EASE } from '@/lib/motion';

interface ApprovalConversationProps {
  comments: ApprovalComment[];
  resolveUserName: (id: string) => string;
  canComment: boolean;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  sending: boolean;
}

export function ApprovalConversation({
  comments,
  resolveUserName,
  canComment,
  value,
  onChange,
  onSend,
  sending,
}: ApprovalConversationProps) {
  const [composing, setComposing] = useState(false);
  return (
    <section aria-labelledby="approval-conversation-title" className="space-y-4 pb-2">
      <h3
        id="approval-conversation-title"
        className="flex items-center gap-2 text-sm font-semibold"
      >
        评论与沟通{' '}
        <CountTick
          value={comments.length}
          className="font-normal text-muted-foreground"
        />
      </h3>
      {comments.length > 0 && (
        <ol className="space-y-5">
          <AnimatePresence initial={false}>
            {comments.map((comment) => (
              <m.li
                key={comment.id}
                layout="position"
                initial={{ opacity: 0, y: 10, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{
                  duration: MOTION_DURATION.normal,
                  ease: MOTION_EASE.outExpo,
                }}
                className="flex min-w-0 gap-3"
              >
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
                >
                  {resolveUserName(comment.authorId).slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
                    <span className="font-medium">{resolveUserName(comment.authorId)}</span>
                    <time dateTime={comment.createdAt} className="text-muted-foreground">
                      {new Date(comment.createdAt).toLocaleString('zh-CN')}
                    </time>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {comment.content}
                  </p>
                </div>
              </m.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
      {canComment && (
        <div className="space-y-2">
          <Textarea
            aria-label="审批评论"
            placeholder="发表评论…"
            rows={composing || value ? 2 : 1}
            className="min-h-10 resize-none"
            value={value}
            disabled={sending}
            onFocus={() => setComposing(true)}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey)) return;
              event.preventDefault();
              if (value.trim() && !sending) onSend();
            }}
          />
          <PresenceSlide show={Boolean(composing || value)}>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={sending}
                onClick={() => {
                  onChange('');
                  setComposing(false);
                }}
              >
                取消
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="gap-1.5"
                disabled={!value.trim() || sending}
                aria-busy={sending}
                title="Ctrl / Cmd + Enter"
                onClick={onSend}
              >
                <SendAnimatedIcon className="h-3.5 w-3.5" />
                {sending ? '发送中…' : '发送'}
              </Button>
            </div>
          </PresenceSlide>
        </div>
      )}
    </section>
  );
}
