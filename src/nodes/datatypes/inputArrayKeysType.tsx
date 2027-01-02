import React from 'react';
import { SelectWidget } from '../../widgets';
import PPGraph from '../../classes/GraphClass';
import PPNode from '../../classes/NodeClass';
import { TRgba } from '../../utils/color';
import { DynamicEnumType } from './dynamicEnumType';
import { EnumStructure, EnumTypeProps } from './enumType';

export const ENTIRE_OBJECT_NAME = '-- Entire Object --';
export const INDEX_NAME = '-- Index --';
export const CONSTANT_NAME = '-- Constant --';

/** The options for picking what an entry provides: the fixed ones, then fields. */
export function getEntryKeyOptions(
  entries: unknown[],
  allowIndex = true,
  allowConstant = false,
): EnumStructure {
  const fields = new Set<string>();
  entries.forEach((entry) => {
    if (typeof entry === 'object' && entry !== null) {
      Object.keys(entry).forEach((key) => fields.add(key));
    }
  });
  return [
    ENTIRE_OBJECT_NAME,
    ...(allowIndex ? [INDEX_NAME] : []),
    ...(allowConstant ? [CONSTANT_NAME] : []),
    ...fields,
  ].map((text) => ({ text }));
}

export default class InputArrayKeysType extends DynamicEnumType {
  parameterName: string;
  nodeID: string;
  allowIndex: boolean;
  allowConstant: boolean;
  constructor(
    parameterName: string,
    nodeID: string,
    allowIndex = true,
    allowConstant = false,
  ) {
    super(
      () => this.getOptions(),
      () => this.onChange(),
    );
    this.parameterName = parameterName;
    this.allowIndex = allowIndex;
    this.nodeID = nodeID;
    this.allowConstant = allowConstant;
  }

  getOptions = () => {
    if (!PPGraph.currentGraph.nodes[this.nodeID]) {
      return [];
    }
    return PPGraph.currentGraph.nodes[this.nodeID].getInputKeyOptions(
      this.parameterName,
      this.allowIndex,
      this.allowConstant,
    );
  };

  // A selection the current data does not offer stays listed, not blank.
  getInputWidget = (props: EnumTypeProps): any => {
    const getOptions = (): EnumStructure => {
      const options: EnumStructure = this.getOptions();
      const selected = props.socketsToUpdate[0]?.data;
      return typeof selected !== 'string' ||
        selected === '' ||
        options.some((option) => option.text === selected)
        ? options
        : [...options, { text: selected }];
    };
    return (
      <SelectWidget
        {...props}
        dataType={this}
        getOptions={getOptions}
        onChange={this.onChange}
      />
    );
  };

  onChange = () => {
    void PPGraph.currentGraph.nodes[this.nodeID].executeOptimizedChain();
  };

  getMetaText(data: any): string {
    return data == undefined ? '' : data;
  }

  getColor(): TRgba {
    return new TRgba(40, 110, 60);
  }

  getDefaultValue(): any {
    return ENTIRE_OBJECT_NAME;
  }
  // cursed, for copy pasting the node
  onNodeAdded(node: PPNode) {
    this.nodeID = node.id;
  }
}
