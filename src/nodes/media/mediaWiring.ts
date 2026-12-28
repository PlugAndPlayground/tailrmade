import type PPSocket from '../../classes/SocketClass';
import { FileType } from '../datatypes/fileType';
import { MediaStreamType, isMediaStream } from '../datatypes/mediaStreamType';

/** An input for a video or audio file, such as Video frames' Resource ID. */
export const wantsMediaFile = (socket: PPSocket): boolean =>
  socket.isInput() &&
  socket.dataType instanceof FileType &&
  socket.dataType.isForMedia();

/**
 * An input a live stream belongs in. A file input counts too: connecting the
 * two puts a Record node in between.
 */
export const wantsMediaStream = (socket: PPSocket): boolean =>
  wantsMediaFile(socket) ||
  (socket.isInput() && socket.dataType instanceof MediaStreamType);

/** Whether an output is a live sound without a picture. */
export const isAudioOnlyStream = (socket: PPSocket): boolean =>
  isMediaStream(socket.data) && socket.data.getTracks().length > 0
    ? socket.data.getVideoTracks().length === 0
    : // nothing to look at while it's off
      socket.getNode()?.type.toLowerCase() === 'microphone';
