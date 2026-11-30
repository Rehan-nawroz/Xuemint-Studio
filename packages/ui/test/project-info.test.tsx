// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProjectInfo } from '../src/inspector/ProjectInfo.js';
import { makeProject } from './project-fixtures.js';

describe('ProjectInfo', () => {
  it('summarizes the film format and workspace', () => {
    render(<ProjectInfo project={makeProject()} dir="trip" />);
    expect(screen.getByRole('heading', { name: 'Project info' })).toBeInTheDocument();
    expect(screen.getByText('Project files location')).toBeInTheDocument();
    expect(screen.getByText('trip')).toBeInTheDocument();
    expect(screen.getByText('320 × 180')).toBeInTheDocument();
    expect(screen.getByText('30 fps')).toBeInTheDocument();
    expect(screen.getByText('SDR · Rec. 709')).toBeInTheDocument();
    expect(screen.getByText('48 kHz')).toBeInTheDocument();
    expect(screen.getByText('00:00:02:00')).toBeInTheDocument();
  });
});
