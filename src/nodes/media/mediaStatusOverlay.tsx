import React from 'react';
import { Box, Typography } from '@mui/material';
import { MediaKind, MediaStatus } from './mediaHelpers';

const text = (
  kind: MediaKind,
  status: MediaStatus,
  offText: string,
  message?: string,
): string | undefined => {
  switch (status) {
    case 'off':
      return offText;
    case 'asking':
      return `Waiting for the ${kind}… Allow it if your browser asks.`;
    case 'on':
      return undefined;
    default:
      return message ?? `The ${kind} isn't available.`;
  }
};

/**
 * The status line over a Webcam or Microphone body, and the "in use" dot
 * while the device is on, so it's clear on the canvas which node holds it.
 */
export const MediaStatusOverlay: React.FC<{
  kind: MediaKind;
  status: MediaStatus;
  message?: string;
  offText: string;
  deviceLabel?: string;
}> = ({ kind, status, message, offText, deviceLabel }) => {
  const shown = text(kind, status, offText, message);
  const problem =
    status === 'denied' || status === 'error' || status === 'unsupported';
  return (
    <>
      {status === 'on' && (
        <Box
          data-cy="media-in-use"
          sx={{
            position: 'absolute',
            top: 6,
            left: 8,
            right: 8,
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            pointerEvents: 'none',
          }}
        >
          <Box
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: '#ff3b30',
              flex: 'none',
              boxShadow: '0 0 4px #ff3b30',
            }}
          />
          <Typography
            variant="caption"
            noWrap
            sx={{ color: '#fff', textShadow: '0 0 3px #000' }}
          >
            {deviceLabel ? `In use · ${deviceLabel}` : 'In use'}
          </Typography>
        </Box>
      )}
      {shown && (
        <Typography
          variant="body2"
          data-cy="media-status"
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            p: 2,
            color: problem ? '#ff8a80' : '#bbb',
            pointerEvents: 'none',
          }}
        >
          {shown}
        </Typography>
      )}
    </>
  );
};
