# Git Merge Driver Setup Instructions

## Step 1: Configure Git to Use the Semantic Merge Driver

Run these commands in your terminal from the repository root:

```bash
# Register the custom merge driver in your local git config
git config merge.semantic-js.name "Semantic JavaScript merge driver"
git config merge.semantic-js.driver "node semantic-merge-driver/merge.js %O %A %B"
```

## Step 2: Create .gitattributes File

Create a `.gitattributes` file in your repository root with the following content:

```bash
# Create .gitattributes file
cat > .gitattributes << 'EOF'
# Use semantic merge driver for JavaScript files
*.js merge=semantic-js
EOF
```

Or manually create `.gitattributes` with this content:
```
# Use semantic merge driver for JavaScript files
*.js merge=semantic-js
```

## Step 3: Verify Setup

Check that the configuration is correct:

```bash
# View the merge driver configuration
git config --get merge.semantic-js.driver

# Should output: node semantic-merge-driver/merge.js %O %A %B
```

## How It Works

When Git encounters a merge conflict in a `.js` file:

1. Git calls: `node semantic-merge-driver/merge.js %O %A %B`
   - `%O` = base/ancestor version (common ancestor)
   - `%A` = current branch version (ours)
   - `%B` = other branch version (theirs)

2. The merge driver:
   - Parses all three versions using tree-sitter AST
   - Identifies which functions/classes/objects were modified
   - If different nodes were modified: merges both changes
   - If same node was modified: exits with error (manual resolution required)

3. Git uses the merged output or reports conflict if driver fails

## Testing the Merge Driver

Create a test scenario:

```bash
# Create a test branch
git checkout -b test-branch

# Make changes to a JS file
echo "function newFeature() { return 'test'; }" >> test.js
git add test.js
git commit -m "Add new feature"

# Go back to main and make different changes
git checkout main
echo "function anotherFeature() { return 'main'; }" >> test.js
git add test.js
git commit -m "Add another feature"

# Try to merge - should use semantic merge driver
git merge test-branch
```

## Troubleshooting

If the merge driver isn't being called:

1. Check `.gitattributes` exists in repo root
2. Verify git config: `git config --list | grep merge.semantic`
3. Ensure Node.js is installed: `node --version`
4. Check merge.js path is correct relative to repo root
5. Try: `git merge --no-ff` to force merge commit

## Uninstall

To remove the custom merge driver:

```bash
# Remove from git config
git config --unset merge.semantic-js.name
git config --unset merge.semantic-js.driver

# Remove or edit .gitattributes
rm .gitattributes
# or remove the *.js line from .gitattributes