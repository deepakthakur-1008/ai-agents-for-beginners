import { MessageCircle, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useMedia } from '../../lib/hooks';
import { Button, Empty, cx } from '../../ui/kit';
import { openPhone } from '../App';
import { useMe } from '../data';
import { ChatList } from './ChatList';
import { ChatView } from './ChatView';
import './chats.css';

/** `crowded` means the practice phone is open next to the page, so there is less room. */
export function ChatsPage({ id, crowded }: { id: string | null; crowded: boolean }) {
  const { connected } = useMe();
  const small = useMedia(crowded ? '(max-width: 1180px)' : '(max-width: 760px)');
  const [jump, setJump] = useState<string | null>(null);
  return (
    <div className={cx('chats', small && 'one')}>
      {/* On a phone the list waits behind the open chat, so you come back to where you were. */}
      <ChatList openId={id} away={small && Boolean(id)} onJump={setJump} />
      {id ? (
        <ChatView key={id} id={id} alone={small} crowded={crowded} jumpTo={jump} onJumped={() => setJump(null)} />
      ) : (
        !small && (
          <div className="chat-none wall">
            <Empty
              icon={MessageCircle}
              title="Choose a chat"
              action={!connected && <Button icon={Smartphone} onClick={openPhone}>Open the practice phone</Button>}
            >
              {connected ? 'Messages from your customers appear on the left as they arrive.' : 'Real chats arrive here once WhatsApp is connected. Until then, write to yourself as a customer from the practice phone.'}
            </Empty>
          </div>
        )
      )}
    </div>
  );
}
