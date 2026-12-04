import React from 'react';
import { useEditor, useNode } from '@craftjs/core';
import { Box, Button, ToggleButton } from '@mui/material';
import InterfaceController from '../../InterfaceController';
import { DATA_DASHBOARD_WIDGET } from '../../utils/constants';
import { convertStaticTextToDynamic } from '../../text/conversion';
import { InlineTextEditor } from '../../text/lexical/InlineTextEditor';
import { STATIC_TEXT_PROFILE } from '../../text/lexical/editorConfig';
import {
  normalizeTextProps,
  resolveTextElementStyle,
  staticTextWidth,
  textDefaultProps,
  TextProps,
} from '../../text/model';
import { TextStyleSettings } from '../../text/TextStyleSettings';
import { TextView } from '../../text/TextView';
import { resolveStaticTextFrameStyle } from '../../text/staticLayout';
import { AlignmentControl } from './SettingsControls';
import { textEditOutlineSx, useParentDirection } from './hooks';

// consecutive keystrokes merge into one craft history entry
const CONTENT_THROTTLE_MS = 500;

/** Static text: tokens are off, so `{{name}}` is just text. */
export const Text = (props: Partial<TextProps> & Record<string, unknown>) => {
  const { isEditMode } = useEditor((state) => ({
    isEditMode: state.options.enabled,
  }));
  const {
    connectors: { connect, drag },
    actions: { setProp },
    parent,
  } = useNode((node) => ({ parent: node.data.parent ?? null }));
  const parentDirection = useParentDirection(parent) ?? 'column';
  const textProps = normalizeTextProps(props);

  return (
    <Box
      ref={(ref: HTMLDivElement | null) => {
        if (ref) connect(drag(ref));
      }}
      sx={{
        ...resolveStaticTextFrameStyle(props, parentDirection),
        ...(isEditMode ? textEditOutlineSx : {}),
      }}
      data-cy="static-text"
      {...{ [DATA_DASHBOARD_WIDGET]: 'true' }}
    >
      {isEditMode ? (
        <InlineTextEditor
          profile={STATIC_TEXT_PROFILE}
          content={textProps.content}
          onChange={(content) =>
            setProp((draft: TextProps) => {
              draft.content = content;
            }, CONTENT_THROTTLE_MS)
          }
          editable
          dataCy="static-text-editor"
          sx={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            ...resolveTextElementStyle(textProps),
          }}
        />
      ) : (
        <TextView {...textProps} />
      )}
    </Box>
  );
};

const TextSettings = () => {
  const {
    id,
    actions: { setProp },
    props,
  } = useNode((node) => ({ props: node.data.props }));
  const { query } = useEditor();

  return (
    <TextStyleSettings
      props={normalizeTextProps(props)}
      update={(mutate) => setProp(mutate)}
    >
      {/* Hug lets the parent's alignment place the text; Fill spans the
          parent so Alignment (text-align) places it. A converted item may
          carry another width (e.g. 300px) - then neither is selected */}
      <AlignmentControl
        value={staticTextWidth(props)}
        label="Width"
        onChange={(value) =>
          setProp((draft: Record<string, unknown>) => {
            draft.width = value;
          })
        }
        options={[
          <ToggleButton
            size="small"
            value="auto"
            key="hug"
            data-cy="text-width-hug"
            title="As wide as its text; the parent's alignment places it"
          >
            Hug
          </ToggleButton>,
          <ToggleButton
            size="small"
            value="100%"
            key="fill"
            data-cy="text-width-fill"
            title="As wide as its parent; Alignment places the text inside"
          >
            Fill
          </ToggleButton>,
        ]}
      />
      <Box sx={{ bgcolor: 'background.default', p: 0.5 }}>
        <Button
          variant="outlined"
          color="secondary"
          size="small"
          fullWidth
          data-cy="convert-to-dynamic-text"
          onClick={() =>
            // the editor's own tree: its latest edits may not be saved yet
            void convertStaticTextToDynamic(
              InterfaceController.displayedSurfaceNodeId!,
              id,
              query.serialize(),
            )
          }
        >
          Convert to dynamic text
        </Button>
      </Box>
    </TextStyleSettings>
  );
};

Text.craft = {
  displayName: 'Text',
  props: { ...textDefaultProps },
  related: {
    settings: TextSettings,
  },
};
