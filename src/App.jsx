import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ARButton } from 'three/examples/jsm/webxr/ARButton.js';

export default function App() {
  const mountRef = useRef(null);
  const [mode, setMode] = useState('basic'); // 'basic' or 'ar'

  // Wire toolbar once
  useEffect(() => {
    const btnBasic = document.getElementById('btnBasic');
    const btnAR = document.getElementById('btnAR');
    const setActive = (m) => {
      setMode(m);
      btnBasic.classList.toggle('active', m === 'basic');
      btnAR.classList.toggle('active', m === 'ar');
    };
    btnBasic.onclick = () => setActive('basic');
    btnAR.onclick = () => setActive('ar');
  }, []);

  useEffect(() => {
    if (!mountRef.current) return;

    // Diagnostics overlay (top-right)
    const diag = document.createElement('div');
    Object.assign(diag.style, {
      position: 'fixed',
      top: '60px',
      right: '12px',
      zIndex: '50',
      background: 'rgba(0,0,0,0.6)',
      color: '#fff',
      padding: '8px 10px',
      borderRadius: '8px',
      fontFamily: 'system-ui, sans-serif',
      fontSize: '12px',
    });
    diag.innerText = 'Booting…';
    document.body.appendChild(diag);
    const logDiag = (msg) => {
      diag.innerText = msg;
    };
    const log = (...args) => {
      console.log(...args);
    };

    // Scene / Camera / Renderer
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      70,
      window.innerWidth / window.innerHeight,
      0.01,
      100
    );
    camera.position.set(0, 0, 1.5);

    // Use alpha:true so we can overlay canvas on camera video in fallback mode
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    mountRef.current.appendChild(renderer.domElement);

    // Ensure the canvas fills the viewport and sits above video
    Object.assign(renderer.domElement.style, {
      position: 'fixed',
      inset: '0px',
      zIndex: '10', // below toolbar/info/touchOverlay (25/30/50) but above camera video (0)
      width: '100vw',
      height: '100vh',
      display: 'block',
    });

    const infoPanel = document.getElementById('infoPanel');
    const touchOverlay = document.getElementById('touchOverlay');
    const cameraFeed = document.getElementById('cameraFeed');

    const isSecure = window.isSecureContext;
    const hasXR = 'xr' in navigator;

    // Start with dark background; switch to transparent when camera fallback is active
    let fallbackCameraActive = false;
    scene.background = new THREE.Color(0x202025);

    // Lights
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.0);
    hemi.position.set(0, 1, 0);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(0.5, 1, 0.5);
    scene.add(dir);

    // Raycaster
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    const showProps = (obj) => {
      const props = obj?.userData?.properties;
      const header = obj?.name || 'Selected object';
      if (!props) {
        infoPanel.textContent = `${header}\nNo properties available.`;
        return;
      }
      infoPanel.textContent =
        `${header}\n` +
        Object.entries(props)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n');
    };

    // BASIC 3D cube
    const testCube = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: 0xff8844 })
    );
    testCube.name = 'Test Cube';
    testCube.userData.pickable = true;
    testCube.userData.properties = {
      name: 'Cube (POC)',
      brand: 'Space Intex',
      material: 'Demo',
      weight_kg: 1.0,
      SKU: 'POC-001',
    };
    testCube.position.set(0, 0, 0);
    scene.add(testCube);

    const onTouchStartBasic = (event) => {
      const touch = event.touches?.[0];
      const clientX = touch ? touch.clientX : event.clientX;
      const clientY = touch ? touch.clientY : event.clientY;
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(scene.children, true);
      const hit = hits.find((h) => h.object.userData?.pickable);
      if (hit) showProps(hit.object);
    };
    renderer.domElement.addEventListener('click', onTouchStartBasic);
    touchOverlay.addEventListener('touchstart', onTouchStartBasic, {
      passive: true,
    });

    // AR mode (WebXR primary + getUserMedia fallback)
    let arBtn = null;
    let xrRefSpace = null;
    let hitTestSource = null;
    let cleanupXR = () => {};
    let cleanupCamera = () => {};

    const reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.09, 0.1, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x00ff99 })
    );
    reticle.matrixAutoUpdate = false;
    reticle.visible = false;
    scene.add(reticle);

    const arBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.25, 0.25),
      new THREE.MeshStandardMaterial({ color: 0x4287f5 })
    );
    arBox.name = 'AR Box';
    arBox.visible = false;
    arBox.userData.pickable = true;
    arBox.userData.properties = {
      name: 'Chair',
      brand: 'Space Intex',
      material: 'Teak wood',
      weight_kg: 7.2,
      SKU: 'CH-4521',
    };
    scene.add(arBox);

    const isWebXRARSupported = async () => {
      if (!isSecure || !hasXR) return false;
      try {
        const supported = await navigator.xr.isSessionSupported('immersive-ar');
        return !!supported;
      } catch (e) {
        console.warn('isSessionSupported threw', e);
        return false;
      }
    };

    const enableWebXRAR = () => {
      renderer.xr.enabled = true;
      try {
        arBtn = ARButton.createButton(renderer, {
          requiredFeatures: ['hit-test'],
        });
        document.body.appendChild(arBtn);
        log('ARButton appended');
      } catch (e) {
        console.error('Failed to create ARButton', e);
        return false;
      }

      const onSessionStart = async () => {
        const session = renderer.xr.getSession();
        try {
          xrRefSpace = await session.requestReferenceSpace('local');
          const viewerSpace = await session.requestReferenceSpace('viewer');
          hitTestSource = await session.requestHitTestSource({
            space: viewerSpace,
          });
          logDiag('✅ WebXR AR started. Move phone to find a surface.');
        } catch (e) {
          console.error('Hit-test init failed', e);
          logDiag('❌ WebXR hit-test failed. Use camera fallback.');
        }
        session.addEventListener('end', () => {
          hitTestSource = null;
          xrRefSpace = null;
          reticle.visible = false;
          logDiag('ℹ️ WebXR session ended.');
        });
      };
      renderer.xr.addEventListener('sessionstart', onSessionStart);

      cleanupXR = () => {
        try {
          arBtn?.remove();
        } catch {}
        renderer.xr.enabled = false;
      };
      return true;
    };

    const enableCameraFallback = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        cameraFeed.srcObject = stream;
        await cameraFeed.play();
        cameraFeed.style.display = 'block';
        fallbackCameraActive = true;
        scene.background = null; // transparent canvas over video
        logDiag('✅ Camera fallback active. Tap to place the box.');

        // Place box at center initially
        arBox.visible = true;
        arBox.position.set(0, 0, -0.6); // ~0.6 m in front of camera
        arBox.quaternion.identity();

        const onTouchPlace = (event) => {
          const touch = event.touches?.[0];
          const clientX = touch ? touch.clientX : event.clientX;
          const clientY = touch ? touch.clientY : event.clientY;
          const rect = renderer.domElement.getBoundingClientRect();
          mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
          mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(mouse, camera);
          // Place at ~0.6 m along the ray
          const pos = new THREE.Vector3();
          raycaster.ray.at(0.6, pos);
          arBox.position.copy(pos);
          arBox.lookAt(camera.position);
        };
        touchOverlay.addEventListener('touchstart', onTouchPlace, {
          passive: true,
        });
        renderer.domElement.addEventListener('click', onTouchPlace);

        cleanupCamera = () => {
          const tracks = stream.getTracks();
          tracks.forEach((t) => t.stop());
          cameraFeed.srcObject = null;
          cameraFeed.style.display = 'none';
          touchOverlay.removeEventListener('touchstart', onTouchPlace);
          renderer.domElement.removeEventListener('click', onTouchPlace);
          fallbackCameraActive = false;
          scene.background = new THREE.Color(0x202025);
          arBox.visible = false;
        };
        return true;
      } catch (e) {
        console.error('Camera fallback failed', e);
        logDiag('❌ Camera permission denied or unavailable.');
        return false;
      }
    };

    // Toggle modes
    const startMode = async () => {
      if (mode === 'ar') {
        const supported = await isWebXRARSupported();
        log(
          `WebXR AR supported: ${supported} (secure:${isSecure} xr:${hasXR})`
        );
        if (supported) {
          enableWebXRAR();
        } else {
          await enableCameraFallback();
        }
      } else {
        // Basic mode
        cleanupXR();
        cleanupCamera();
        cameraFeed.style.display = 'none';
        fallbackCameraActive = false;
        scene.background = new THREE.Color(0x202025);
        logDiag('✅ Basic 3D: spinning cube should be visible.');
      }
    };
    startMode();

    // Animation loop
    const clock = new THREE.Clock();
    const tmpMat = new THREE.Matrix4();
    const animate = () => {
      const dt = clock.getDelta();

      // Spin basic cube
      testCube.rotation.y += dt * 0.8;
      testCube.rotation.x += dt * 0.4;

      // WebXR hit-test placement
      const frame = renderer.xr.getFrame?.();
      if (frame && hitTestSource && xrRefSpace) {
        const hitTestResults = frame.getHitTestResults(hitTestSource);
        if (hitTestResults.length > 0) {
          const hit = hitTestResults[0];
          const pose = hit.getPose(xrRefSpace);
          if (pose) {
            reticle.visible = true;
            reticle.matrix.fromArray(pose.transform.matrix);
            if (!arBox.visible) {
              arBox.visible = true;
              arBox.position.setFromMatrixPosition(reticle.matrix);
              arBox.quaternion.setFromRotationMatrix(reticle.matrix);
            }
          }
        } else {
          reticle.visible = false;
        }
      }

      renderer.render(scene, camera);
      requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);

    // Resize
    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', onResize);

    // Cleanup
    return () => {
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('click', onTouchStartBasic);
      touchOverlay.removeEventListener('touchstart', onTouchStartBasic);
      cleanupXR();
      cleanupCamera();
      renderer.dispose();
      mountRef.current?.removeChild(renderer.domElement);
      diag.remove();
    };
  }, [mode]);

  // Full viewport container
  return (
    <div
      ref={mountRef}
      style={{ height: '100vh', width: '100vw', display: 'block' }}
    />
  );
}
