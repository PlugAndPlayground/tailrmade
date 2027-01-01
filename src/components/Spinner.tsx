import React from 'react';
import { CircularProgress, Paper, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AIFollowToggle, { useAIFollowState } from './AIFollowToggle';

interface SpinnerProps {
  visible: boolean;
  message: string;
  isSuccess?: boolean;
  isExiting?: boolean;
}

const Spinner: React.FC<SpinnerProps> = ({
  visible,
  message,
  isSuccess = false,
  isExiting = false,
}) => {
  const { running: isAIRunning } = useAIFollowState();

  if (!visible) return null;

  return (
    <Paper
      elevation={3}
      sx={{
        position: 'fixed',
        top: '20px',
        left: '50%',
        transform: `translateX(-50%) translateY(${isExiting ? '-20px' : '0px'})`,
        zIndex: 9999,
        padding: '12px 20px',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        borderRadius: '8px',
        minWidth: '200px',
        maxWidth: 'calc(100vw - 16px)',
        // a fixed width keeps the toggle in place while the messages change
        ...(isAIRunning && { width: '400px' }),
        bgcolor: 'background.default',
        opacity: isExiting ? 0 : 1,
        transition: 'all 0.3s ease-out',
      }}
    >
      {isSuccess ? (
        <CheckCircleIcon sx={{ color: 'success.main' }} />
      ) : (
        <CircularProgress size={24} color="primary" />
      )}
      <Typography
        variant="body2"
        noWrap={isAIRunning}
        sx={isAIRunning ? { flex: 1, minWidth: 0 } : undefined}
      >
        {message}
      </Typography>
      {isAIRunning && <AIFollowToggle />}
    </Paper>
  );
};

export default Spinner;
