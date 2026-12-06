import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Stack,
  Typography,
} from '@mui/material';
import DashboardIcon from '@mui/icons-material/Dashboard';
import PolylineIcon from '@mui/icons-material/Polyline';
import FileUploadOutlinedIcon from '@mui/icons-material/FileUploadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import InterfaceController, { ListenEvent } from '../InterfaceController';
import PPGraph from '../classes/GraphClass';
import PPStorage from '../PPStorage';
import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  ThumbnailSource,
  captureThumbnail,
  thumbnailFromFile,
} from '../utils/appThumbnail';

/**
 * The current app's link preview picture, kept up to date. Fetches it for
 * a cloud app, which opens without it.
 */
export function useCurrentGraphThumbnail(): string | undefined {
  const [thumbnail, setThumbnail] = useState<string | undefined>(
    () => PPGraph.currentGraph?.thumbnail,
  );
  useEffect(() => {
    const sync = () => {
      setThumbnail(PPGraph.currentGraph?.thumbnail);
      void PPStorage.getInstance().fetchCurrentGraphThumbnail();
    };
    const listener = InterfaceController.addListeners(
      [
        ListenEvent.GraphThumbnailChanged,
        ListenEvent.GraphConfigured,
        ListenEvent.GraphChanged,
      ],
      (_data, event) =>
        event === ListenEvent.GraphThumbnailChanged
          ? setThumbnail(PPGraph.currentGraph?.thumbnail)
          : sync(),
    );
    sync();
    return () => InterfaceController.removeListener(listener);
  }, []);
  return thumbnail;
}

interface AppThumbnailEditorProps {
  value: string | undefined;
  /** a new jpeg data url, or null to remove the picture */
  onChange: (thumbnail: string | null) => void | Promise<unknown>;
  /** the app is someone else's: show the picture, offer no changes */
  readOnly?: boolean;
  /** ask for a picture, as when the app is about to go public without one */
  suggest?: boolean;
  /** caps the preview's width, for places where it is not the main thing */
  maxPreviewWidth?: number;
}

const showError = (error: unknown) =>
  InterfaceController.showSnackBar(
    error instanceof Error ? error.message : String(error),
    { variant: 'error' },
  );

export function AppThumbnailEditor({
  value,
  onChange,
  readOnly = false,
  suggest = false,
  maxPreviewWidth,
}: AppThumbnailEditorProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const run = async (make: () => Promise<string | null>) => {
    setBusy(true);
    try {
      await onChange(await make());
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };

  const capture = (source: ThumbnailSource) =>
    run(() => captureThumbnail(source));

  return (
    <Stack spacing={1} data-cy="app-thumbnail-editor">
      {suggest && !value && !readOnly && (
        <Alert severity="info" data-cy="app-thumbnail-suggestion">
          Add a picture so that shared links show what your app looks like.
        </Alert>
      )}
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          maxWidth: maxPreviewWidth,
          aspectRatio: `${THUMBNAIL_WIDTH} / ${THUMBNAIL_HEIGHT}`,
          borderRadius: 1,
          overflow: 'hidden',
          border: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {value ? (
          <img
            src={value}
            alt="Link preview picture"
            data-cy="app-thumbnail-image"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <Stack
            spacing={0.5}
            sx={{ alignItems: 'center', color: 'text.secondary' }}
          >
            <ImageOutlinedIcon />
            <Typography variant="caption">No preview picture</Typography>
          </Stack>
        )}
        {busy && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: 'rgba(0, 0, 0, 0.35)',
            }}
          >
            <CircularProgress size={28} />
          </Box>
        )}
      </Box>
      {!readOnly && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <Button
            size="small"
            variant="outlined"
            color="secondary"
            startIcon={<DashboardIcon />}
            disabled={busy}
            onClick={() => void capture('User interface')}
            data-cy="app-thumbnail-capture-ui"
          >
            Capture app
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="secondary"
            startIcon={<PolylineIcon />}
            disabled={busy}
            onClick={() => void capture('Graph')}
            data-cy="app-thumbnail-capture-graph"
          >
            Capture canvas
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="secondary"
            startIcon={<FileUploadOutlinedIcon />}
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            data-cy="app-thumbnail-upload"
          >
            Upload
          </Button>
          {value && (
            <Button
              size="small"
              color="secondary"
              startIcon={<DeleteOutlineIcon />}
              disabled={busy}
              onClick={() => void run(async () => null)}
              data-cy="app-thumbnail-remove"
            >
              Remove
            </Button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            data-cy="app-thumbnail-file-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // the same file chosen again must still fire a change
              event.target.value = '';
              if (file) void run(() => thumbnailFromFile(file));
            }}
          />
        </Box>
      )}
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {readOnly
          ? "Shown when this app's link is shared."
          : "Shown when your app's link is shared. Others see it only while the app is public."}
      </Typography>
    </Stack>
  );
}

/** the app tab's section: changes are stored right away */
export function AppThumbnailPanel(): React.ReactElement {
  const thumbnail = useCurrentGraphThumbnail();
  const [readOnly, setReadOnly] = useState(
    () => !PPStorage.getInstance().isCurrentGraphOwner(),
  );
  useEffect(() => {
    const listener = InterfaceController.addListeners(
      [
        ListenEvent.GraphConfigured,
        ListenEvent.GraphChanged,
        ListenEvent.UserIsLoggedIn,
      ],
      () => setReadOnly(!PPStorage.getInstance().isCurrentGraphOwner()),
    );
    return () => InterfaceController.removeListener(listener);
  }, []);
  if (readOnly && !thumbnail) return <></>;
  return (
    <Box data-cy="app-thumbnail-panel" sx={{ bgcolor: 'background.paper' }}>
      <Box sx={{ px: 2, py: 1, color: 'text.primary' }}>Link preview</Box>
      <Box sx={{ p: 2, bgcolor: 'background.default' }}>
        <AppThumbnailEditor
          value={thumbnail}
          readOnly={readOnly}
          onChange={(next) =>
            PPStorage.getInstance().setCurrentGraphThumbnail(next)
          }
        />
      </Box>
    </Box>
  );
}
