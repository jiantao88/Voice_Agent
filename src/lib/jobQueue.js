import crypto from 'node:crypto';

function publicJob(job) {
  return {
    id: job.id,
    type: job.type,
    label: job.label,
    cancelable: job.cancelable,
    status: job.status,
    progress: job.progress,
    message: job.message,
    error: job.error,
  };
}

export function createJobQueue({ onUpdate } = {}) {
  const jobs = new Map();

  function publish(job) {
    onUpdate?.(publicJob(job));
  }

  function start({ type, label, cancelable = true, run }) {
    const job = {
      id: crypto.randomUUID(),
      type,
      label,
      cancelable,
      status: 'running',
      progress: 0,
      message: '',
      error: '',
      controller: new AbortController(),
    };
    jobs.set(job.id, job);
    publish(job);
    const progress = (percent, message) => {
      if (job.status !== 'running') return;
      job.progress = Math.max(0, Math.min(100, Number(percent) || 0));
      if (message) job.message = String(message);
      publish(job);
    };
    job.done = Promise.resolve()
      .then(() => run(job.controller.signal, progress))
      .then(result => {
        if (job.controller.signal.aborted) throw new Error('已取消');
        job.status = 'done';
        job.progress = 100;
        publish(job);
        return result;
      })
      .catch(error => {
        job.status = job.controller.signal.aborted || job.status === 'cancelled' ? 'cancelled' : 'error';
        job.error = error?.message || String(error);
        publish(job);
        throw error;
      }).finally(() => jobs.set(job.id, publicJob(job)));
    return job;
  }

  function cancel(id) {
    const job = jobs.get(id);
    if (!job) return null;
    if (job.cancelable && job.status === 'running') {
      job.status = 'cancelled';
      job.message = '正在取消';
      job.controller.abort(new Error('已取消'));
      publish(job);
    }
    return publicJob(job);
  }

  function list() {
    return [...jobs.values()].map(publicJob);
  }

  return { start, cancel, list };
}
