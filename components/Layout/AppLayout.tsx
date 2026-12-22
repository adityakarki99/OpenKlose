import React from 'react';
import { Outlet } from 'react-router-dom';
import Navbar from './Navbar';

const AppLayout: React.FC = () => {
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-app-bg text-app-primary">
      <Navbar />
      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
};

export default AppLayout;
