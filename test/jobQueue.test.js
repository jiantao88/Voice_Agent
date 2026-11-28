import { describe, expect, it } from 'vitest';
import { createJobQueue } from '../src/lib/jobQueue.js';

describe('job queue', () => {
  it('reports progress and cancels a running job', async () => {
    const updates = [];
    const queue = createJobQueue({ onUpdate: job => updates.push(job.status) });
    const job = queue.start({
      type: 'retranscribe',
      label: '重新转写',
      run: async (signal, progress) => {
        progress(20, '读取音频');
        await new Promise(resolve => setTimeout(resolve, 20));
        if (signal.aborted) throw new Error('已取消');
        return 'done';
      },
    });
    queue.cancel(job.id);
    await expect(job.done).rejects.toThrow('已取消');
    expect(queue.list()[0]).toMatchObject({ status: 'cancelled', label: '重新转写' });
    expect(updates).toContain('cancelled');
  });
});
