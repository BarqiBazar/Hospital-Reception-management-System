import { Toast } from 'primereact/toast';
import { useRef } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { SystemNotices } from '@/features/updates/components/SystemNotices';

function App() {
  const toast = useRef(null);

  return (
    <main className='min-h-screen font-smooth'>
      <Toast ref={toast}  position='top-center'/>
      <Outlet />
      <SystemNotices />
    </main>
  );
}

export default App;
