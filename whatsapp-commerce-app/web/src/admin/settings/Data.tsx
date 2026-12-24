import { Download } from 'lucide-react';
import { post } from '../../lib/api';
import { Button, ask, useAction } from '../../ui/kit';
import { useMe, useProducts } from '../data';
import { Panel } from './section';

export function DataSettings() {
  const { connected } = useMe();
  const { data: products } = useProducts();
  const [clear, clearing] = useAction(async () => {
    const yes = await ask({ title: 'Delete the practice data?', text: 'This deletes the sample products and codes, every practice order, and every practice customer with their chats. What you added yourself stays.', action: 'Delete practice data', danger: true });
    if (yes) await post('/practice/clear');
  }, 'Done');
  const [load, loading] = useAction(() => post('/practice/sample'), 'Sample data is ready');
  return (
    <>
      <Panel title="Save a copy" text="One file with your chats, customers, orders, products and settings. Photos, voice notes and recorded calls are kept next to it on your server, in the same folder.">
        <p className="hint">It has your customers’ details in it, so keep it somewhere only you can open.</p>
        <div className="buttons"><a className="btn" href="/download/backup"><Download aria-hidden /><span>Download a backup</span></a></div>
      </Panel>
      <Panel title="Practice data" text="The made-up customers and products that let you try things out.">
        <div className="buttons">
          <Button kind="danger" busy={clearing} onClick={clear}>Delete practice data</Button>
          {!connected && products?.length === 0 && <Button busy={loading} onClick={load}>Add sample products and chats</Button>}
        </div>
      </Panel>
    </>
  );
}
