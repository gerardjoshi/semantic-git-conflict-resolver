const TreeSitter = require('web-tree-sitter');
const fs = require('fs');
const path = require('path');

/**
 * Semantic Git Merge Driver using web-tree-sitter
 * Resolves conflicts by analyzing AST nodes instead of text lines
 */

class SemanticMerger {
  constructor() {
    this.parser = null;
    this.language = null;
  }

  async initialize() {
    // web-tree-sitter initialization - init() is on Parser class
    await TreeSitter.Parser.init();
    this.parser = new TreeSitter.Parser();
    const wasmPath = path.join(__dirname, 'node_modules', 'tree-sitter-javascript', 'tree-sitter-javascript.wasm');
    this.language = await TreeSitter.Language.load(wasmPath);
    this.parser.setLanguage(this.language);
  }

  parseFile(content) {
    return this.parser.parse(content);
  }

  /**
   * Extract all top-level nodes with their metadata
   */
  extractNodes(tree) {
    const nodes = [];
    const cursor = tree.walk();
    
    const traverse = () => {
      const node = cursor.currentNode;
      
      // Capture significant nodes (functions, classes, variable declarations, etc.)
      if (this.isSignificantNode(node)) {
        nodes.push({
          type: node.type,
          text: node.text,
          startPosition: node.startPosition,
          endPosition: node.endPosition,
          startIndex: node.startIndex,
          endIndex: node.endIndex,
          id: this.generateNodeId(node)
        });
      }

      if (cursor.gotoFirstChild()) {
        do {
          traverse();
        } while (cursor.gotoNextSibling());
        cursor.gotoParent();
      }
    };

    traverse();
    return nodes;
  }

  /**
   * Determine if a node is significant for merge analysis
   */
  isSignificantNode(node) {
    const significantTypes = [
      'function_declaration',
      'arrow_function',
      'function',
      'method_definition',
      'class_declaration',
      'lexical_declaration',
      'variable_declaration',
      'expression_statement',
      'if_statement',
      'for_statement',
      'while_statement',
      'return_statement',
      'object',
      'array'
    ];
    
    return significantTypes.includes(node.type) && node.parent?.type === 'program';
  }

  /**
   * Generate a unique identifier for a node based on its structure
   */
  generateNodeId(node) {
    // Use type and position as a simple identifier
    // For functions/classes, try to extract the name
    let identifier = node.type;
    
    if (node.type === 'function_declaration' || node.type === 'class_declaration') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        identifier += ':' + nameNode.text;
      }
    } else if (node.type === 'method_definition') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        identifier += ':' + nameNode.text;
      }
    } else if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
      // Extract variable name
      const declarator = node.descendantsOfType('variable_declarator')[0];
      if (declarator) {
        const nameNode = declarator.childForFieldName('name');
        if (nameNode) {
          identifier += ':' + nameNode.text;
        }
      }
    }
    
    return identifier + '@' + node.startIndex;
  }

  /**
   * Compare two nodes to determine if they represent the same logical entity
   */
  isSameLogicalNode(node1, node2) {
    // Same type is required
    if (node1.type !== node2.type) {
      return false;
    }

    // Extract identifiers without position
    const id1 = node1.id.split('@')[0];
    const id2 = node2.id.split('@')[0];
    
    return id1 === id2;
  }

  /**
   * Check if two nodes have the same content
   */
  nodesAreIdentical(node1, node2) {
    return node1.text === node2.text;
  }

  /**
   * Perform three-way merge
   */
  async merge(baseContent, branchAContent, branchBContent) {
    const baseTree = this.parseFile(baseContent);
    const branchATree = this.parseFile(branchAContent);
    const branchBTree = this.parseFile(branchBContent);

    const baseNodes = this.extractNodes(baseTree);
    const branchANodes = this.extractNodes(branchATree);
    const branchBNodes = this.extractNodes(branchBTree);

    // Track which nodes have been modified
    const modifications = {
      branchA: new Map(),
      branchB: new Map()
    };

    // Identify changes in Branch A
    for (const aNode of branchANodes) {
      const baseNode = baseNodes.find(b => this.isSameLogicalNode(b, aNode));
      if (baseNode && !this.nodesAreIdentical(baseNode, aNode)) {
        modifications.branchA.set(aNode.id.split('@')[0], aNode);
      } else if (!baseNode) {
        // New node in Branch A
        modifications.branchA.set(aNode.id.split('@')[0], aNode);
      }
    }

    // Identify changes in Branch B
    for (const bNode of branchBNodes) {
      const baseNode = baseNodes.find(b => this.isSameLogicalNode(b, bNode));
      if (baseNode && !this.nodesAreIdentical(baseNode, bNode)) {
        modifications.branchB.set(bNode.id.split('@')[0], bNode);
      } else if (!baseNode) {
        // New node in Branch B
        modifications.branchB.set(bNode.id.split('@')[0], bNode);
      }
    }

    // Check for conflicts (same node modified in both branches)
    for (const [key, aNode] of modifications.branchA) {
      if (modifications.branchB.has(key)) {
        const bNode = modifications.branchB.get(key);
        if (!this.nodesAreIdentical(aNode, bNode)) {
          throw new Error(`Manual resolution required: Both branches modified ${key}`);
        }
      }
    }

    // Build merged result
    return this.buildMergedContent(baseContent, branchAContent, branchBContent, 
                                   baseNodes, branchANodes, branchBNodes, 
                                   modifications);
  }

  /**
   * Build the merged content by combining non-conflicting changes
   */
  buildMergedContent(baseContent, branchAContent, branchBContent,
                     baseNodes, branchANodes, branchBNodes, modifications) {
    // Create a map to track which version of each node to use
    const finalNodes = new Map();

    // Start with all base nodes
    for (const node of baseNodes) {
      const logicalId = node.id.split('@')[0];
      finalNodes.set(logicalId, { node, source: 'base' });
    }

    // Override with Branch A modifications
    for (const [logicalId, node] of modifications.branchA) {
      finalNodes.set(logicalId, { node, source: 'branchA' });
    }

    // Override with Branch B modifications (only if not modified by Branch A)
    for (const [logicalId, node] of modifications.branchB) {
      if (!modifications.branchA.has(logicalId)) {
        finalNodes.set(logicalId, { node, source: 'branchB' });
      }
    }

    // Add new nodes from Branch A that don't exist in base
    for (const node of branchANodes) {
      const logicalId = node.id.split('@')[0];
      const baseNode = baseNodes.find(n => this.isSameLogicalNode(n, node));
      if (!baseNode && !finalNodes.has(logicalId)) {
        finalNodes.set(logicalId, { node, source: 'branchA' });
      }
    }

    // Add new nodes from Branch B that don't exist in base or Branch A
    for (const node of branchBNodes) {
      const logicalId = node.id.split('@')[0];
      const baseNode = baseNodes.find(n => this.isSameLogicalNode(n, node));
      const branchANode = branchANodes.find(n => this.isSameLogicalNode(n, node));
      if (!baseNode && !branchANode && !finalNodes.has(logicalId)) {
        finalNodes.set(logicalId, { node, source: 'branchB' });
      }
    }

    // Convert map to array and sort by original position
    const allNodes = Array.from(finalNodes.values()).map(item => item.node);
    
    allNodes.sort((a, b) => {
      const aBase = baseNodes.find(n => this.isSameLogicalNode(n, a));
      const bBase = baseNodes.find(n => this.isSameLogicalNode(n, b));
      
      if (aBase && bBase) {
        // Both exist in base, maintain original order
        return aBase.startIndex - bBase.startIndex;
      } else if (aBase) {
        // Only a exists in base, it comes first
        return -1;
      } else if (bBase) {
        // Only b exists in base, it comes first
        return 1;
      } else {
        // Neither in base, maintain relative order from branches
        return a.startIndex - b.startIndex;
      }
    });

    // Build the merged content
    const mergedParts = allNodes.map(node => node.text);
    return mergedParts.join('\n\n');
  }
}

/**
 * Main entry point
 */
async function main() {
  const args = process.argv.slice(2);
  
  if (args.length !== 3) {
    console.error('Usage: node merge.js <base-file> <branchA-file> <branchB-file>');
    process.exit(1);
  }

  const [basePath, branchAPath, branchBPath] = args;

  try {
    // Read file contents
    const baseContent = fs.readFileSync(basePath, 'utf-8');
    const branchAContent = fs.readFileSync(branchAPath, 'utf-8');
    const branchBContent = fs.readFileSync(branchBPath, 'utf-8');

    // Initialize merger
    const merger = new SemanticMerger();
    await merger.initialize();

    // Perform merge
    const mergedContent = await merger.merge(baseContent, branchAContent, branchBContent);

    // Output merged result
    console.log(mergedContent);
    process.exit(0);

  } catch (error) {
    console.error('Merge failed:', error.message);
    console.error('Stack trace:', error.stack);
    process.exit(1);
  }
}

// Run if called directly
if (require.main === module) {
  main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}

module.exports = { SemanticMerger };

// Made with Bob
