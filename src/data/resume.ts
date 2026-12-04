// Copy that only the résumé page uses. Experience, education, papers,
// recognition and links come from site.ts; projects come from the collection.
export const resume = {
  updated: 'December 2026',
  summary:
    'AI/ML engineer at Bharat Forge, building computer vision that checks factory work as it happens. The system is rolling out to 10+ NVIDIA Jetson edge stations, and I am the primary inventor on its patent. I also own the ROS 2 software platform for a robotic bin-picking cell, and I build AI agents and tools for myself away from work.',
  skillGroups: [
    {
      label: 'Vision & edge',
      items: ['NVIDIA Jetson', 'TensorRT', 'Isaac Sim', 'PyTorch', 'OpenCV'],
    },
    {
      label: 'Robotics & software',
      items: ['ROS 2', 'Python', 'FastAPI', 'Docker', 'Kubernetes', 'PostgreSQL', 'React'],
    },
    {
      label: 'AI tooling',
      items: ['Claude Code', 'Codex', 'Cursor', 'Hermes Agent', 'MCP', 'Home Assistant', 'Obsidian'],
    },
  ],
};
