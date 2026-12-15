import React, { useEffect, useState } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  IconButton,
  Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import LockIcon from '@mui/icons-material/Lock';
import RefreshIcon from '@mui/icons-material/Refresh';
import * as styles from './../utils/style.module.css';
import { getConfigData, writeTextToClipboard } from '../utils/utils';
import {
  SerializedGraph,
  SerializedNode,
  SerializedSelection,
} from '../utils/interfaces';
import { GRAPH_DATA_VERSION } from '../utils/graphMigrations';
import PPGraph from '../classes/GraphClass';
import PPNode from '../classes/NodeClass';
import PPStorage from '../PPStorage';
import InterfaceController, { ListenEvent } from '../InterfaceController';
import CodeEditor from './Editor';
import { InspectorSection } from './InspectorSection';
import { AppListingPanel } from './AppListingEditor';

type ActionButtonProps = {
  source: PPGraph | PPNode;
  sourceCode: string;
};

function ActionButtons(props: ActionButtonProps) {
  const isNode = props.source instanceof PPNode;

  const replaceGraph = async (sourceCode) => {
    const graphId = PPGraph.currentGraph.id;
    await PPStorage.getInstance()
      .getGraphNameFromDB(graphId)
      .then(async (graphName) => {
        const newSerializedGraph = JSON.parse(sourceCode) as SerializedGraph;
        const newStoredGraph =
          PPStorage.getInstance().potentiallyConvertSerializedGraphToStoredGraph(
            newSerializedGraph,
          );
        newStoredGraph.name = graphName || graphId;
        newStoredGraph.id = graphId;
        await PPStorage.getInstance().loadGraphFromData(newStoredGraph);
      });
  };

  const replaceNode = async () => {
    const newSerializedNode = JSON.parse(props.sourceCode) as SerializedNode;
    await PPGraph.currentGraph.perform_action_replaceNodeFromSerializedData(
      (props.source as PPNode).serialize(),
      newSerializedNode,
    );
  };

  const createNewNode = async () => {
    const newSerializedSelection = JSON.parse(
      `{"version": ${GRAPH_DATA_VERSION},"nodes": [${props.sourceCode}],"links": []}`,
    ) as SerializedSelection;
    await PPGraph.currentGraph.perform_action_pasteNodes(
      newSerializedSelection,
    );
  };

  return isNode ? (
    <Box
      sx={{
        m: 1,
      }}
    >
      <ButtonGroup variant="outlined" size="small" fullWidth>
        <Button onClick={replaceNode}>Replace</Button>
        <Button onClick={createNewNode}>Create new</Button>
      </ButtonGroup>
    </Box>
  ) : (
    <Box
      sx={{
        m: 1,
      }}
    >
      <ButtonGroup variant="outlined" size="small" fullWidth>
        <Button onClick={() => replaceGraph(props.sourceCode)}>
          Replace app with this config
        </Button>
      </ButtonGroup>
    </Box>
  );
}

type SourceContentProps = {
  header: string;
  editable: boolean;
  source: PPGraph | PPNode | string;
  /**
   * inside a section that already shows the header and the background:
   * only the buttons and the editor
   */
  embedded?: boolean;
};

export function SourceContent(props: SourceContentProps) {
  const sourceIsString = typeof props.source === 'string';
  const [sourceCode, setSourceCode] = useState('');

  useEffect(() => {
    setSourceCode('');
  }, [props.source]);

  const loadData = () => {
    const data = sourceIsString
      ? (props.source as string)
      : getConfigData(props.source as PPGraph | PPNode);
    setSourceCode(data);
  };

  return (
    <Box
      id={`inspector-source-content-${props.header}`}
      sx={{ bgcolor: props.embedded ? undefined : 'background.paper' }}
    >
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          py: 0.5,
        }}
      >
        <Box
          sx={{
            flexGrow: 1,
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          {!props.embedded && (
            <Box sx={{ pl: 0, color: 'text.primary' }}>{props.header}</Box>
          )}
          {!props.editable && (
            <LockIcon sx={{ pl: '2px', fontSize: '16px', opacity: 0.5 }} />
          )}
          <IconButton
            size="small"
            onClick={() => writeTextToClipboard(sourceCode)}
            sx={{
              pl: 0.5,
              borderRadius: 0,
            }}
          >
            <ContentCopyIcon sx={{ fontSize: '16px' }} />
          </IconButton>
        </Box>
        <IconButton
          sx={{
            borderRadius: 0,
            right: '0px',
            fontSize: '16px',
            padding: 0,
            height: '24px',
            lineHeight: '150%',
          }}
          onClick={loadData}
          title="Load data"
          className={styles.menuItemButton}
        >
          <Box
            sx={{
              color: 'text.secondary',
              fontSize: '10px',
              px: 0.5,
            }}
          >
            Load data
          </Box>
          <RefreshIcon sx={{ fontSize: '16px' }} />
        </IconButton>
      </Box>
      <CodeEditor
        value={sourceCode}
        editable={props.editable}
        language="json"
        onChange={(value) => {
          setSourceCode(value);
        }}
      />
      {!sourceIsString && sourceCode !== '' && (
        <ActionButtons
          source={props.source as PPGraph | PPNode}
          sourceCode={sourceCode}
        />
      )}
    </Box>
  );
}

export const InfoContent = ({ graph }: { graph: PPGraph }) => {
  // a save changes the date on the same graph object, so redraw on it
  const [, setVersion] = useState(0);
  useEffect(() => {
    const listener = InterfaceController.addListener(
      ListenEvent.GraphChanged,
      () => setVersion((version) => version + 1),
    );
    return () => InterfaceController.removeListener(listener);
  }, []);
  const saved = graph.date ? graph.date.toLocaleString() : 'not saved yet';
  return (
    <InspectorSection
      data-cy="info-content"
      title="App information"
      summary={
        <Typography variant="caption" noWrap sx={{ color: 'text.secondary' }}>
          {saved}
        </Typography>
      }
    >
      <Typography
        variant="caption"
        sx={{ display: 'block', color: 'text.secondary' }}
      >
        ID: {graph.id || 'N/A'}
        <br />
        Saved: {saved}
      </Typography>
      <AppListingPanel />
    </InspectorSection>
  );
};
