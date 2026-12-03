import { useState } from 'react';
import toast from 'react-hot-toast';
import { Download } from 'lucide-react';
import { Btn } from './ui';
import { useAuth } from '../context/AuthContext';
import { exportResource } from '../api/endpoints';
import { downloadBlob, filenameFromDisposition, messageFromBlobError } from '../lib/download';
import { useI18n } from '../i18n/useI18n';

/** Owner + GM are the top gym-privileged roles that may export Excel. */
export function canExportExcel(user) {
  return user?.role === 'Owner' || user?.role === 'General Manager';
}

const PART_DOWNLOAD_GAP_MS = 450;
const MAX_EXPORT_PARTS = 200;

function headerFlag(headers, name) {
  const value = headers?.[name] ?? headers?.[name.toLowerCase()];
  return value === '1' || value === 'true' || value === true;
}

function headerNumber(headers, name) {
  const value = Number(headers?.[name] ?? headers?.[name.toLowerCase()]);
  return Number.isFinite(value) ? value : null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reusable Excel export control. Renders nothing unless the signed-in user
 * is Owner / General Manager.
 *
 * Downloads every matching row across multiple ≤5k-row files when needed.
 *
 * @param {{ resource: string, params?: object, disabled?: boolean, label?: string, variant?: string, size?: string }} props
 */
export default function ExportExcelButton({
  resource,
  params = {},
  disabled = false,
  label,
  variant = 'outline',
  size = 'sm',
}) {
  const { user } = useAuth();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  if (!canExportExcel(user)) return null;

  const onClick = async () => {
    if (!resource || busy) return;
    setBusy(true);
    try {
      let part = 1;
      let files = 0;
      let exportedRows = 0;
      let sawRowCount = false;
      let hasMore = true;

      while (hasMore && part <= MAX_EXPORT_PARTS) {
        const res = await exportResource(resource, { ...params, part });
        const filename = filenameFromDisposition(
          res.headers?.['content-disposition'],
          part > 1 ? `forma-${resource}-part${part}.xlsx` : `forma-${resource}.xlsx`,
        );
        downloadBlob(res.data, filename);

        const rows = headerNumber(res.headers, 'x-export-rows');
        if (rows != null && rows >= 0) {
          exportedRows += rows;
          sawRowCount = true;
        }
        files += 1;

        hasMore = headerFlag(res.headers, 'x-export-has-more');
        // Empty trailing part should never happen, but stop if the API returns none.
        if (rows === 0) hasMore = false;

        if (hasMore) {
          part += 1;
          await sleep(PART_DOWNLOAD_GAP_MS);
        }
      }

      if (files > 1 && sawRowCount) {
        toast.success(
          t('Exported {count} rows across {files} files', {
            count: exportedRows,
            files,
          }),
        );
      } else if (sawRowCount) {
        toast.success(t('Exported {count} rows to Excel', { count: exportedRows }));
      } else {
        toast.success(t('Export Excel'));
      }
    } catch (err) {
      toast.error(await messageFromBlobError(err, t('Export failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Btn
      variant={variant}
      size={size}
      onClick={onClick}
      disabled={disabled || busy || !resource}
      title={t('Export Excel')}
    >
      <Download size={14} />
      {busy ? t('Exporting…') : (label || t('Export Excel'))}
    </Btn>
  );
}
