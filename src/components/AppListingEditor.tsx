import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Stack,
  TextField,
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
  AppListingChanges,
  LISTING_DESCRIPTION_MAX_LENGTH,
  LISTING_IMAGE_HEIGHT,
  LISTING_IMAGE_WIDTH,
  LISTING_TITLE_MAX_LENGTH,
  ListingImageSource,
  captureListingImage,
  listingImageFromFile,
} from '../utils/appListingImage';

/** What the editor shows: the listing's text and its picture. */
export interface ListingValue {
  title?: string;
  description?: string;
  image?: Blob;
}

const readCurrentListing = (): ListingValue => {
  const graph = PPGraph.currentGraph;
  return {
    title: graph?.listing?.title,
    description: graph?.listing?.description,
    image: graph?.listingImage,
  };
};

/**
 * The current app's listing and name, kept up to date. Fetches the listing
 * of a cloud app, which opens without it.
 */
export function useCurrentGraphListing(): {
  listing: ListingValue;
  name: string;
} {
  const [listing, setListing] = useState(readCurrentListing);
  const [name, setName] = useState(() => PPGraph.currentGraph?.name ?? '');
  useEffect(() => {
    const sync = () => {
      setListing(readCurrentListing());
      setName(PPGraph.currentGraph?.name ?? '');
      void PPStorage.getInstance().fetchCurrentGraphListing();
    };
    const listener = InterfaceController.addListeners(
      [
        ListenEvent.GraphListingChanged,
        ListenEvent.GraphConfigured,
        ListenEvent.GraphChanged,
      ],
      (_data, event) =>
        event === ListenEvent.GraphListingChanged
          ? setListing(readCurrentListing())
          : sync(),
    );
    sync();
    return () => InterfaceController.removeListener(listener);
  }, []);
  return { listing, name };
}

/** An address the browser can show `blob` at, revoked when it changes. */
function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

/** what link previews say when the owner wrote no description */
export const fallbackDescription = (title: string) =>
  `Open "${title}", an app made with tailrmade.`;

interface AppListingEditorProps {
  value: ListingValue;
  onChange: (changes: AppListingChanges) => void | Promise<unknown>;
  /** the app's name: the title when none is set */
  fallbackTitle: string;
  /**
   * when text changes are passed on: every keystroke, for a form that saves
   * them later, or when a field is left, for changes stored right away
   */
  commitText?: 'change' | 'blur';
  /** the app is someone else's: show the listing, offer no changes */
  readOnly?: boolean;
  /** ask for a listing, as when the app is about to go public without one */
  suggest?: boolean;
  /** caps the preview's width, for places where it is not the main thing */
  maxPreviewWidth?: number;
}

const showError = (error: unknown) =>
  InterfaceController.showSnackBar(
    error instanceof Error ? error.message : String(error),
    { variant: 'error' },
  );

export function AppListingEditor({
  value,
  onChange,
  fallbackTitle,
  commitText = 'change',
  readOnly = false,
  suggest = false,
  maxPreviewWidth,
}: AppListingEditorProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(value.title ?? '');
  const [description, setDescription] = useState(value.description ?? '');
  const fileInput = useRef<HTMLInputElement>(null);
  const imageUrl = useObjectUrl(value.image);

  useEffect(() => setTitle(value.title ?? ''), [value.title]);
  useEffect(() => setDescription(value.description ?? ''), [value.description]);

  const run = async (make: () => Promise<Blob | null>) => {
    setBusy(true);
    try {
      await onChange({ image: await make() });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };

  const capture = (source: ListingImageSource) =>
    run(() => captureListingImage(source));

  const textField = (
    field: 'title' | 'description',
    label: string,
    text: string,
    setText: (text: string) => void,
    maxLength: number,
    stored: string | undefined,
  ) => (
    <TextField
      variant="filled"
      size="small"
      fullWidth
      label={label}
      value={text}
      multiline={field === 'description'}
      minRows={field === 'description' ? 2 : undefined}
      placeholder={field === 'title' ? fallbackTitle : undefined}
      helperText={`${text.length}/${maxLength}`}
      slotProps={{
        input: { disableUnderline: true },
        htmlInput: { maxLength, 'data-cy': `app-listing-${field}` },
        inputLabel: { shrink: true },
      }}
      onChange={(event) => {
        setText(event.target.value);
        if (commitText === 'change') {
          void onChange({ [field]: event.target.value });
        }
      }}
      onBlur={() => {
        if (commitText === 'blur' && text !== (stored ?? '')) {
          void onChange({ [field]: text });
        }
      }}
    />
  );

  const shownTitle = title.trim() || fallbackTitle;
  const shownDescription =
    description.trim() || fallbackDescription(shownTitle);

  return (
    <Stack spacing={1.5} data-cy="app-listing-editor">
      {suggest && !value.image && !value.description && !readOnly && (
        <Alert severity="info" data-cy="app-listing-suggestion">
          Add a description and a picture, so that shared links show what your
          app is about.
        </Alert>
      )}
      {!readOnly && (
        <>
          {textField(
            'title',
            'Title',
            title,
            setTitle,
            LISTING_TITLE_MAX_LENGTH,
            value.title,
          )}
          {textField(
            'description',
            'Description',
            description,
            setDescription,
            LISTING_DESCRIPTION_MAX_LENGTH,
            value.description,
          )}
        </>
      )}
      {/* the card a shared link unfurls into */}
      <Box
        data-cy="app-listing-preview"
        sx={{
          width: '100%',
          maxWidth: maxPreviewWidth,
          borderRadius: 1,
          overflow: 'hidden',
          border: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
        <Box
          sx={{
            position: 'relative',
            aspectRatio: `${LISTING_IMAGE_WIDTH} / ${LISTING_IMAGE_HEIGHT}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          {imageUrl ? (
            <img
              src={imageUrl}
              alt="Link preview picture"
              data-cy="app-listing-image"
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
        <Box sx={{ px: 1.5, py: 1 }}>
          <Typography
            variant="body2"
            noWrap
            sx={{ fontWeight: 600, color: 'text.primary' }}
          >
            {shownTitle}
          </Typography>
          <Typography
            variant="caption"
            component="p"
            sx={{
              color: 'text.secondary',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {shownDescription}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.disabled' }}>
            {window.location.host}
          </Typography>
        </Box>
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
            data-cy="app-listing-capture-ui"
          >
            Capture user interface
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="secondary"
            startIcon={<PolylineIcon />}
            disabled={busy}
            onClick={() => void capture('Graph')}
            data-cy="app-listing-capture-graph"
          >
            Capture graph
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="secondary"
            startIcon={<FileUploadOutlinedIcon />}
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            data-cy="app-listing-upload"
          >
            Upload
          </Button>
          {value.image && (
            <Button
              size="small"
              color="secondary"
              startIcon={<DeleteOutlineIcon />}
              disabled={busy}
              onClick={() => void run(async () => null)}
              data-cy="app-listing-remove-image"
            >
              Remove picture
            </Button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            data-cy="app-listing-file-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // the same file chosen again must still fire a change
              event.target.value = '';
              if (file) void run(() => listingImageFromFile(file));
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

/** the link preview in the App information section: changes are stored right away */
export function AppListingPanel(): React.ReactElement {
  const { listing, name } = useCurrentGraphListing();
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
  if (readOnly && !listing.image && !listing.title && !listing.description) {
    return <></>;
  }
  return (
    <Box data-cy="app-listing-panel" sx={{ mt: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 1, color: 'text.primary' }}>
        Link preview
      </Typography>
      <AppListingEditor
        value={listing}
        fallbackTitle={name}
        commitText="blur"
        readOnly={readOnly}
        onChange={(changes) =>
          PPStorage.getInstance().updateCurrentGraphListing(changes)
        }
      />
    </Box>
  );
}
