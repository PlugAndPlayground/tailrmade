import React, { useEffect, useState } from 'react';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import PPGraph from '../classes/GraphClass';
import InterfaceController, { ListenEvent } from '../InterfaceController';
import { Rail } from './Rail';
import LeftRightDrawer from './LeftRightDrawer';
import DashboardColumn from './dashboard/GraphOverlayDashboard';
import { TMIconNoShadow } from '../utils/icons';
import { useResolvedAppTheme } from '../utils/theme/store';
import { useIsSmallScreen } from '../utils/utils';
import {
  getStackView,
  goToOpenedApp,
  useIsStackLayout,
  useStackView,
} from '../utils/layoutModel';
import { BottomBar } from './BottomBar';
import { LeftsideContainer } from '../containers/LeftsideContainer';
import { DashboardEditor } from './dashboard/DashboardEditor';
import { getDashboardBackground, LeftDrawerView } from '../utils/constants';
import { DrawerSide, IOverlay } from '../utils/interfaces';
import { SHELL_CONSTANTS } from '../utils/constants';
import {
  VISIBILITY_ACTION,
  TVisibilityAction,
} from '../utils/constants_shared';
import {
  APP_RISK_PANEL_WIDTH,
  AppRiskDialog,
  useAppRiskReviewOpen,
} from './AppRiskDialog';

type ShellLayoutProps = {
  overlayState: IOverlay;
  updateOverlayState: (newState: Partial<IOverlay>) => void;
  isEditMode: boolean;
  appView: boolean;
  toggleAppView: (action: TVisibilityAction) => void;
  toggleMaximized: (action: TVisibilityAction) => void;
  setDashboardWidthPercentage: (percentage: number) => void;
  setContextMenuPosition: React.Dispatch<React.SetStateAction<number[]>>;
  setIsGraphContextMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  currentGraph: PPGraph;
};

const ShellLayout: React.FunctionComponent<ShellLayoutProps> = (props) => {
  const smallScreen = useIsSmallScreen();
  const stackLayout = useIsStackLayout();
  const stackView = useStackView();
  const riskReviewOpen = useAppRiskReviewOpen();
  const [canvasElement, setCanvasElement] = useState<HTMLDivElement | null>(
    null,
  );
  const { appView, overlayState } = props;
  const dashboardVisible = stackLayout
    ? stackView === 'ui'
    : appView || overlayState[DrawerSide.DASHBOARD].visible;
  const appTokens = useResolvedAppTheme().tokens;
  const isDashboardMaximised =
    overlayState[DrawerSide.DASHBOARD].visible &&
    overlayState[DrawerSide.DASHBOARD].maximized;

  // Picking an app out of the apps list on the phone goes to the opened app
  useEffect(() => {
    if (!stackLayout) {
      return;
    }
    const listenerId = InterfaceController.addListener(
      ListenEvent.GraphConfigured,
      () => {
        if (
          PPGraph.currentGraph.graphConfiguredAndReady &&
          getStackView() === 'apps'
        ) {
          goToOpenedApp(PPGraph.currentGraph);
        }
      },
    );
    return () => InterfaceController.removeListener(listenerId);
  }, [stackLayout]);

  if (stackLayout) {
    return (
      <>
        {stackView !== 'graph' && (
          <Box
            data-cy="stack-view"
            data-stack-view={stackView}
            sx={{
              position: 'fixed',
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              zIndex: 20,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              background: getDashboardBackground().toString(),
              pointerEvents: 'auto',
            }}
          >
            {stackView === 'ui' && (
              <DashboardEditor
                isVisible
                isEditMode={false}
                appView
                overlayState={overlayState}
                updateOverlayState={props.updateOverlayState}
              />
            )}
            {stackView === 'ai' && (
              <LeftsideContainer activeView={LeftDrawerView.AI} />
            )}
            {stackView === 'apps' && (
              <LeftsideContainer activeView={LeftDrawerView.GRAPHS} />
            )}
          </Box>
        )}

        {stackView === 'graph' && props.currentGraph && (
          <Box
            data-cy="stack-graph-header"
            sx={{
              position: 'fixed',
              top: 'calc(env(safe-area-inset-top) + 12px)',
              left: '12px',
              right: '12px',
              zIndex: 30,
              display: 'flex',
              alignItems: 'baseline',
              gap: '8px',
              userSelect: 'none',
              pointerEvents: 'none',
            }}
          >
            <Typography
              data-cy="stack-app-name"
              sx={{
                color: 'primary.main',
                fontSize: '14px',
                fontWeight: 500,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {props.currentGraph.name}
            </Typography>
            <Typography
              data-cy="stack-explore-only"
              sx={{
                flex: 'none',
                color: 'primary.main',
                opacity: 0.6,
                fontSize: '11px',
              }}
            >
              View only · edit on desktop
            </Typography>
          </Box>
        )}

        <BottomBar />
        <AppRiskDialog dashboardVisible={dashboardVisible} />
      </>
    );
  }

  return (
    <Box
      data-cy="shell-layout"
      sx={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'stretch',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      {!appView && (
        <Box
          sx={{
            display: 'flex',
            flex: 'none',
            position: 'relative',
            zIndex: 30,
          }}
        >
          <Rail
            overlayState={overlayState}
            setContextMenuPosition={props.setContextMenuPosition}
            setIsGraphContextMenuOpen={props.setIsGraphContextMenuOpen}
            isEditMode={props.isEditMode}
            toggleAppView={props.toggleAppView}
          />
        </Box>
      )}

      <AppRiskDialog
        canvasElement={canvasElement}
        dashboardVisible={dashboardVisible}
      />

      <LeftRightDrawer
        isLeft={true}
        hidden={appView}
        overlayState={overlayState}
        updateOverlayState={props.updateOverlayState}
      />

      <DashboardColumn
        overlayState={overlayState}
        updateOverlayState={props.updateOverlayState}
        isEditMode={props.isEditMode}
        appView={appView}
        toggleMaximized={props.toggleMaximized}
        setDashboardWidthPercentage={props.setDashboardWidthPercentage}
      />

      <Box
        data-cy="canvas-strip"
        ref={setCanvasElement}
        sx={{
          display: appView || isDashboardMaximised ? 'none' : 'block',
          flex: '1 1 0',
          minWidth: smallScreen
            ? 0
            : `${SHELL_CONSTANTS.MIN_CANVAS_STRIP_WIDTH}px`,
          position: 'relative',
          pointerEvents: 'none',
        }}
      >
        {props.currentGraph && !overlayState[DrawerSide.DASHBOARD].visible && (
          <Box
            data-cy="shell-app-name"
            sx={{
              position: 'absolute',
              top: '13px',
              left: '8px',
              color: 'primary.main',
              fontSize: '14px',
              fontWeight: 500,
              userSelect: 'none',
              cursor: 'pointer',
              pointerEvents: 'auto',
            }}
            onClick={() => {
              InterfaceController.setShowGraphEdit(true);
            }}
          >
            {props.currentGraph.name}
          </Box>
        )}
      </Box>

      <LeftRightDrawer
        isLeft={false}
        reservedWidth={
          riskReviewOpen && !dashboardVisible ? APP_RISK_PANEL_WIDTH : 0
        }
        hidden={appView}
        overlayState={overlayState}
        updateOverlayState={props.updateOverlayState}
      />

      {appView && (
        <Tooltip title="Back to Build view (Esc)" placement="right">
          <IconButton
            data-cy="app-view-exit-button"
            aria-label="Back to Build view"
            size="small"
            onClick={() => props.toggleAppView(VISIBILITY_ACTION.CLOSE)}
            sx={{
              position: 'fixed',
              top: '4px',
              left: '8px',
              zIndex: 1310,
              padding: 0,
              width: '32px',
              borderRadius: '4px',
              pointerEvents: 'auto',
              transition: 'opacity 0.15s ease-in-out',
              '--svg-fill-color': appTokens['text.primary'],
              '& path': { transition: 'fill 0.15s ease-in-out' },
              '&:hover': {
                opacity: 1,
                backgroundColor: 'transparent',
                '--svg-fill-color': appTokens.primary,
              },
            }}
          >
            <TMIconNoShadow />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
};

export default ShellLayout;
