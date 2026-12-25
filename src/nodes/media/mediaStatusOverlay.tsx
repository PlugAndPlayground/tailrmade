import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import {
  ACTIONS,
  getSocketChecksum,
  PNPAction,
  SetSocketValueActionArgs,
} from '../../classes/Action';
import type HybridNode2 from '../../classes/HybridNode2';
import type PPNode from '../../classes/NodeClass';
import { SOCKET_TYPE } from '../../utils/constants';
import {
  getCanvasGrabThroughSx,
  getWidgetControlProps,
  WIDGET_CONTROL_ATTRIBUTE,
} from '../../utils/nodeInteractivity';
import { isProblem, MediaKind, MediaStatus } from './mediaHelpers';

/**
 * Whether the body can offer a Turn on button: not when Active is wired from
 * elsewhere, such as an app's switch, which would set it straight back.
 */
export const canTurnOn = (node: PPNode, activeName: string): boolean =>
  !node.getInputSocketByName(activeName)?.hasLink();

/** Switches Active on as one undoable edit, so the device starts. */
export const turnOn = (node: PPNode, activeName: string): void => {
  const socket = node.getInputSocketByName(activeName);
  if (!socket || socket.hasLink()) return;
  const args: SetSocketValueActionArgs = {
    nodeID: node.id,
    socketName: activeName,
    socketType: SOCKET_TYPE.IN,
    newValue: true,
  };
  void PNPAction(
    ACTIONS.SET_SOCKET_VALUE,
    args,
    { ...args, newValue: socket.data },
    getSocketChecksum(socket),
  );
};

/**
 * The status overlay lets the pointer through to the picture, so its Turn on
 * button needs pointer events handed back. On the canvas these nodes follow
 * the widget rules (see isWidget): marked controls take a single click while
 * the rest of the body drags the node, except in a multi-selection, and on a
 * phone, where the canvas only pans.
 */
export const mediaBodyGrabThroughSx = (
  node: HybridNode2,
  inDashboard: boolean,
) => {
  if (inDashboard) {
    return { [`& [${WIDGET_CONTROL_ATTRIBUTE}]`]: { pointerEvents: 'auto' } };
  }
  return node.isCanvasInteractionBlocked() ? {} : getCanvasGrabThroughSx();
};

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
  // shown while off, as a button that switches the device on
  onTurnOn?: () => void;
}> = ({ kind, status, message, offText, deviceLabel, onTurnOn }) => {
  const shown = text(kind, status, offText, message);
  const problem = isProblem(status);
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
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 1.5,
            p: 2,
            pointerEvents: 'none',
          }}
        >
          <Typography
            variant="body2"
            data-cy="media-status"
            sx={{ textAlign: 'center', color: problem ? '#ff8a80' : '#bbb' }}
          >
            {shown}
          </Typography>
          {status === 'off' && onTurnOn && (
            <Button
              variant="contained"
              size="small"
              data-cy="media-turn-on"
              {...getWidgetControlProps()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onTurnOn();
              }}
            >
              Turn on {kind}
            </Button>
          )}
        </Box>
      )}
    </>
  );
};
