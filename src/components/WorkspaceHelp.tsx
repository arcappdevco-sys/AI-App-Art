type WorkspaceView = "storyboard" | "storyboard2" | "workflow" | "editor" | "compositor" | "visualize";

type WorkspaceGuide = {
  title: string;
  steps: string[];
};

const GUIDES: Record<WorkspaceView, WorkspaceGuide> = {
  visualize: {
    title: "Visualize",
    steps: [
      "Drag a blank node onto the canvas or click it to add one, then type a name.",
      "Drag a bottom connector onto empty canvas to create a connected node, or connect it to an existing node's top connector.",
      "Select a node or connection and press Delete to remove it. This canvas is for planning and does not run models.",
    ],
  },
  storyboard: {
    title: "Storyboard",
    steps: [
      "Import a numbered shot list locally without an API, or choose Gemini, OpenAI, Atlas Cloud, or Topview to turn a freeform script into shots.",
      "Use local Ollama Chat to draft or refine a storyboard, then choose Use in storyboard on a compatible response.",
      "Add a frame image to each shot or generate one. Provider usage may be billed.",
      "Choose To workflow on a shot to send its frame into the workflow builder.",
    ],
  },
  workflow: {
    title: "Workflow",
    steps: [
      "Drag input and model nodes from the library onto the canvas, or click to add them, then connect their ports.",
      "Drag a connector onto empty canvas and choose a compatible node to create and connect it.",
      "Open Commercials to add product, character and location presets; generate and approve images before connecting them.",
      "Use Auto layout to arrange connected workflows and group related nodes.",
      "Scroll the mouse wheel over the canvas to zoom, and use Fit View to find the whole graph.",
      "Use the VFX relighting workflow to extract a frame, create a lighting reference, and guide a video edit.",
      "The extracted frame can be edited with any listed image-edit model that accepts image references.",
      "Configure nodes and check the run mode and cost estimate before running; provider usage may be billed.",
      "Camera-track JSON is prompt guidance only; it does not lock a model to exact 3D motion.",
    ],
  },
  storyboard2: {
    title: "Storyboard",
    steps: [
      "Use Start fresh to reset the current Storyboard canvas, then upload or paste a script.",
      "Drag a connector onto empty canvas and choose a compatible node to create and connect it.",
      "Scroll the mouse wheel over the canvas to zoom, and use Fit View to find the whole graph.",
      "Add a first storyboard and generate a single image in black and white or colour.",
      "Analyze characters and locations, then generate and approve multi-view character and location sheets. Location sheets can optionally include a top view.",
      "In location review, optionally generate a detailed description for each location and check its separate assumptions before approval.",
      "After approving a character sheet and location image, generate the automatically connected updated storyboard at the bottom. A 360° video is optional and requires a reference-to-video model for multi-view sheets.",
      "Below an updated storyboard image, detect and review crops in the Panel splitter. Save them, then send them to Video editor Footage to create still clips.",
      "Cloud analysis and generation can incur provider charges.",
    ],
  },
  editor: {
    title: "Video editor",
    steps: [
      "Add a shared workflow video with +, or upload video and audio in Footage.",
      "Drag the divider below the viewer to resize the preview and timeline panels.",
      "Arrange and trim clips; choose Transition, then click between clips to add a dissolve.",
      "Add still images to Footage, choose their duration and pan/zoom, then add them as timeline clips.",
      "Choose 720p, 1080p, or 4K UHD and landscape or portrait before exporting MOV, MP4, or PNG frames.",
      "New still clips use the selected output dimensions. Server export requires FFmpeg with libx264.",
    ],
  },
  compositor: {
    title: "Compositor",
    steps: [
      "Drag the divider below the Viewer to resize it and the node graph.",
      "Scroll the mouse wheel over the node graph to zoom, and use Fit View to find the whole graph.",
      "Start with a template or add nodes, then connect their image ports.",
      "Drag a connector onto empty canvas and choose a compatible node to create and connect it.",
      "Send frame exports to Workflow as 640 × 360 images for use as lighting references.",
      "Choose 720p, 1080p, or 4K UHD and landscape or portrait for PNG and WebM exports.",
      "Choose media in a Media node and preview the result in Viewer.",
      "Connect a video Media node directly to Smart Matte for paid LTX generation, or use its offline manual mask mode.",
      "Smart Matte saves its result; resume interrupted requests and check fal.ai before clearing them. PNG preserves alpha; WebM does not.",
      "Hover over a node for a short description. Connect Tracker motion to a Mask or Transform when needed.",
    ],
  },
};

export default function WorkspaceHelp({ activeView }: { activeView: WorkspaceView }) {
  const guide = GUIDES[activeView];

  return (
    <details className="ff-workspace-help" aria-label={`${guide.title} quick guide`}>
      <summary>Quick guide</summary>
      <section className="ff-workspace-help-panel" aria-label={`${guide.title} instructions`}>
        <h2>{guide.title} quick guide</h2>
        <ol>
          {guide.steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </section>
    </details>
  );
}
