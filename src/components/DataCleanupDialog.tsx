import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface CleanupStats {
  recordCount: number;
  totalCost: number;
  cutoffDate: string;
}

export default function DataCleanupDialog() {
  const [stats, setStats] = useState<CleanupStats | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    void invoke<CleanupStats>('get_cleanup_stats')
      .then((res) => {
        if (res.recordCount > 0) {
          setStats(res);
          setShow(true);
        }
      })
      .catch(() => {
        /* legacy command removed in v2; cleanup runs automatically on startup */
      });
  }, []);

  if (!show || !stats) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-gray-800 rounded-lg p-6 max-w-md mx-4 text-sm text-gray-200">
        <p>{stats.recordCount} expired records before {stats.cutoffDate}.</p>
        <button
          onClick={() => setShow(false)}
          className="mt-4 px-3 py-1.5 bg-gray-700 rounded"
        >
          Close
        </button>
      </div>
    </div>
  );
}
