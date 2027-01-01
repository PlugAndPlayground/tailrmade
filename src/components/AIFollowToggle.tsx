import React, { useSyncExternalStore } from 'react';
import { Button, Tooltip } from '@mui/material';
import LocationDisabledIcon from '@mui/icons-material/LocationDisabled';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import {
  getAIFollowState,
  setFollowingAI,
  subscribeToAIFollow,
} from '../services/AIFollow';
import { stopFollowingAI } from '../pixi/utils-pixi';
import { userPreferencesStore } from './userPreferencesStore';

export const useAIFollowState = () =>
  useSyncExternalStore(subscribeToAIFollow, getAIFollowState);

const AIFollowToggle: React.FC = () => {
  const { following } = useAIFollowState();

  const toggle = () => {
    if (following) {
      stopFollowingAI();
    } else {
      void setFollowingAI(true);
    }
    void userPreferencesStore.save({ aiFollow: !following });
  };

  return (
    <Tooltip
      title={
        following
          ? 'The view moves to what the AI is working on. Click to stop, or just move the canvas.'
          : 'Jump to what the AI is working on and follow it'
      }
    >
      <Button
        size="small"
        variant={following ? 'contained' : 'outlined'}
        startIcon={following ? <MyLocationIcon /> : <LocationDisabledIcon />}
        aria-pressed={following}
        data-cy="ai-follow-toggle"
        // keep the keyboard where the user was working
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        sx={{ flexShrink: 0, minWidth: 116 }}
      >
        {following ? 'Following' : 'Follow'}
      </Button>
    </Tooltip>
  );
};

export default AIFollowToggle;
